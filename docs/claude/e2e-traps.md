# Playwright spec traps

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: writing or debugging a spec. Index: `CLAUDE.md`.

**A SPEC MOVES BY ADDRESS. A PLAYER MOVES BY THUMB, AND THE TWO ARE DIFFERENT REQUESTS.**
`page.goto` asks for a whole document. Tapping a tab asks for page data, through the service
worker (`public/sw.js`). Until 2026-10-11 the worker answered those from its cache FIRST, keyed
by address alone — so a member who took over somebody's phone and tapped Money was shown that
person's money, card and place on the board, and anybody re-opening the app was shown the first
tab they tapped as it was the last time.
Every spec, the every-screen walk and the control crawl were green over it, because none of them
taps. `e2e/shared-phone.spec.ts` does, and compares the screen with what that person is shown in
a clean browser that has no worker.

Two things to carry forward. **When a check is about what one PERSON sees, compare the screen,
not a word on it**: the first measurement of this looked for a name, found the right names (a
money page names everybody in the pot), and called it safe. And **the worker keeps nobody's
pages** — four static files and nothing else. The cache it had was for opening a tab with no
signal, which it never managed; if that is ever wanted it has to be BUILT, with each kept page
filed under the person it belongs to. Do not switch page caching back on to get it.

**AND A SPEC TYPES INTO A PAGE THAT LOADED LONG AGO.** The server is next door, so the script
is there before the first key. On a course it is not: a screen is drawn seconds before its
script arrives, and until 2026-10-11 anything typed in that gap was on the screen and unknown to
the page — a round code with Continue grey for ever. `TypedBeforeLoad` in the root layout
closes it for every text box. To test anything about a form's first seconds, hold the script
back (`page.route("**/_next/static/**/*.js", …)`, as `e2e/typed-before-load.spec.ts` does) and
type with `pressSequentially` — and wait for the page to be live before a `fill`, or the spec
itself is the slow-connection user and fails three steps later on a disabled button.

A dropdown or tick-box chosen before the page is live is put back by design (`TypedBeforeLoad.tsx`; Score entry's player and round are the two that are kept, `usePickedBeforeLive`); call `live()` (`e2e/live.ts`) first (a page object's `open()` is a load too) — `e2e-live-before-the-first-dropdown-or-tick-box.test.ts` refuses a first press after a load without it (nightly G117-1). The same for **Publish to players**: the server draws the button enabled, so `toBeEnabled` passes on a page React does not hold yet and the press is never heard — call `live()` on it before the first press after a load (the same test refuses it; nightly 52153709890).

**AND A SPEC'S SAVE LANDS BEFORE THE NEXT TAP. ON A COURSE THE NEXT TAP COMES FIRST.** A card
saves itself after every hole. Until 2026-10-13 each save was sent on its own, so on one bar a
player three holes ahead of their signal had three saves in the air, and they arrived in whatever
order the network liked: the second to land carried a revision the first had already replaced,
and the server answered that somebody else had changed the card. The player was shown the
"Use theirs / Keep mine" chooser over a card nobody but them had touched. Next door to the
server a save is back in twenty milliseconds and none of this can happen, so every scoring spec
was green over it.

Two things hold it now. **One save is out at a time** (`usePendingCard`: `mayStartSend`, and
`landed()` for anything that must follow the last one, which certifying does), and a newer card
goes when the one before it is back. And **the server does not call a card it already holds a
conflict** (`scorecard-write.ts`): a retry of a save whose answer was lost is the same card, not
somebody's edit. `e2e/slow-signal-scoring.spec.ts` holds every save back and scores ahead of
them; to test anything about what happens BETWEEN a tap and its answer, delay the answer
(`page.route` on the action's POST) rather than waiting for a quiet network.

**AND EVERY HOLE SAYS WHERE ITS SCORE IS (the honest card, 2026-10-25).** "On your phone", "Sent"
or "Not sent", a mark on the strip and the words at the hole, from `usePendingCard().holes` —
worked out from the card the queue holds to send against what the last answered save READ BACK
from the row it wrote (`writeScorecard`'s `stored`, the play and match actions' `card` / `holes`).
A save that resolves with a read-back that disagrees is not a landing. A spec that waits for the
card's line reads "Sent" (it was "Saved"); `e2e/honest-card.spec.ts` holds the saves back, cuts the
signal, and compares the screen with the database hole by hole. Tapping a name on a round code no
longer reloads the page — the claim's own answer draws the card — and `e2e/round-code-on-3g.spec.ts`
times it on slow 3G.

**AND A BUTTON THAT WAITS FOR THE SCRIPT WAITS FOR ALL OF IT (2026-10-25).** On slow 3G (400 kbit/s,
400 ms a request) the cold `/play` drew its code box at 1.8 s and Continue woke at 7.8 s. Measured
request by request, not read: the page brought down 351 KB — scripts 193, fonts 105, the document
44, the style sheet 9 — and Continue could be pressed only once React had taken the page over,
which is after the LAST script chunk, all of it sharing the one line with the fonts. Nothing on the
page was slow; the button simply had to wait for everything. Three things were found and done:

- **Continue takes a press from the first paint (1.9 s), and a press made before the page is live
  is HELD on the page** (`HeldBeforeLoad`, a tiny inline script) and taken up the moment React is
  there. The box and the names are also real forms (`openCodeForm` since one code box, `claimPlayerSlotForm`,
  through `useActionState`), posted the plain way with JavaScript off, or if the page has still not
  woken ten seconds after the press.
  **The plain post was built first and MEASURED WORSE**: it put the names on screen at 3.3 s instead
  of 7.4, and the pad that takes a score 2 s LATER (12.5 s against 10.1, a key every 300 ms) —
  every post is a new page, and the page being left was part-way through its scripts and fonts,
  which start again. The obvious fix and the fast one were different things, and only timing the
  WHOLE flow could tell. Two traps found on the way: React writes hidden `$ACTION_…` boxes into such
  a form and never takes them over, so "is the page live" must not read the first `input` it finds
  (the spec's control was vacuous until it had to say yes once the script landed); and a held press
  must keep the form's contents from the moment of the press — read when the page woke, while
  `TypedBeforeLoadSync` hands the box to React, the box was EMPTY and an empty code was sent.
  **On WebKit a page whose scripts never come is never PAINTED** (Safari shows the old page until
  the new one finishes loading or has enough content), and Playwright's click then waits in
  "stable" for ever with the button plainly in the snapshot. So a let-go press leaves a mark and the
  next page stops loading (`window.stop()`); a press from a stopped page passes the mark on, so the
  code → names → "You're keeping …" walk is painted at every step (round scoring-by-group-1-2 hung
  on the confirmation's Yes). A new `/play` form that posts without script carries
  `data-held-until-live` or `data-plain-post`, or its page is never stopped — `held-press-let-go.test.ts`
  sweeps for it. The card has neither on purpose: its pad needs its scripts, which may yet come.
- **The icon sprite went down twice in every document**: drawn by a server component, it was the
  page AND, again, the page's data for React — 37 KB of `/play`'s 44. `IconSprite` is a client
  component now whose symbols exist only in the server's copy (`typeof window` is fixed at build
  time), and the browser reads them back from the page. Every document in the app is ~19 KB lighter.
- **`next/link` in the root `not-found.tsx` cost every page outside the player app 16 KB**: it is in
  the root layout's tree, and its client reference was filed with the player layout's chunks, so
  `/play` fetched four chunks of a layout it is not in. Plain links there now.

After: 316 KB, 25 requests; for a thumb that types at once, the pad takes a score at 8.3 s from
opening the link (10.6 s before), and 0.9 s from a name to the pad once the page is live (1.4 s
before). **What is NOT fixed, and why**: a pad needs its script, and the framework alone is ~104 KB
— two seconds of that line — so "a card within 2 s of opening the link" cannot be met on this
throttle by any page that needs a script to take a score. The next levers, measured and not taken
without a ruling: the fonts (105 KB at VeryHigh priority beside the scripts — a third of what the
page brings down), and the sprite's 19 KB still in every document's HTML.

Two things to carry forward. **Measure the page by its requests before choosing a fix** — the
obvious suspects (data fetched before render, the service worker, the hydration patch) were none of
it. And **DevTools' throttle shares the line between every request alike**: the style sheet waits
behind thirty script chunks there, which HTTP/2's priorities would not let happen on Vercel, so the
draw time it reports is a little pessimistic and the byte counts are the figure to trust.

**AND A BUILD MADE ON WINDOWS HINTS NO FONT, SO THIS MACHINE CANNOT SEE WHAT A PHONE
DOWNLOADS.** Until 2026-10-13 every screen fetched five font files before it knew which it would
draw — 248 KB — and no local run or screenshot showed it, because next/font's manifest comes out
empty on Windows (`src/app/fonts.ts` says why). Production is built on Linux. So
`e2e/weight-budget.json` is kept PER PLATFORM, `e2e/fonts.spec.ts` says in a line when the rule
about hints was not exercised, and the figure to believe is the one the phone part prints on
GitHub: two hints a screen, three on a player's Today.

**AND THE FRONT DOOR IS NOT ITS FULL HEIGHT WHEN IT HAS LOADED.** The story of a round is a plain
section until the page's script starts, and then a scroll-told track: on a phone the page is
14,021px tall half a second after it loads and 16,559px a second after, and everything below the
story — the pricing, the sign-in box — is 2,500 to 3,500px further down. Three rounds on one
batch each stopped on a front-door test because of it (2026-10-13): one read where the sign-up
form was on arrival and scrolled there later; one pressed "Send reset link" in the instant the
page grew, and the press landed where the button had been. Three more walks read the page's
height on arrival and would NOT have failed — they would have stopped short of the bottom and
called the rest clean. **Any test of the front door awaits `landingSettled(page)`
(`e2e/landing-settled.ts`) before it measures or presses**, and one that scrolls to a thing asks
where the thing is at the moment it scrolls. The visitor is fine: somebody already at the
sign-up form keeps their place to the pixel on Chrome's engine and on Safari's — measured, after
it had been assumed otherwise and written down as a fault that was not there.

**ONE WEBKIT CHECK RUNS ON EVERY PULL REQUEST (2026-11-14).** Job `e2e-webkit-door` in `ci.yml` runs
`e2e/front-door.spec.ts` (sign-up, log-in, reset, sign-out) on WebKit's iPhone profile in the Playwright
image, which already holds WebKit, against the same bundle as the shards, with `E2E_PLAIN_HTTP=1`. Round
G636 had cost 2 h 43 min to learn what it says in minutes. It is not in the shard matrix, so `e2e-cover`
does not count it; `verify` needs it. Everything else on WebKit is still by hand, as below.

**AND THE SUITE IS CHROMIUM UNLESS YOU ASK.** Most players hold an iPhone, which is WebKit.
`E2E_ENGINE=webkit npx playwright test` runs the same three projects on it (CI installs Chromium
only, so this is by hand: `npx playwright install webkit` once). Two things to know before
believing a red WebKit run:

- **Start the server for it with `E2E_PLAIN_HTTP=1`.** The e2e server is a production build over
  plain http, and WebKit does not send a Secure cookie there — so every flow where the SERVER
  sets the cookie (sign-up, set-password, a round code) silently signs nobody in, and the spec
  fails three steps later on a screen that says "Enter your score". `secure-cookies.ts` drops the
  flag for that run and refuses to on Vercel. Start it WITHOUT the variable for Chromium runs.
- **"TypeError: Load failed" is a real finding; "Fetch API cannot load … due to access control
  checks" is not.** Both mean a request was dropped because the page was left. The second is the
  framework's own and `page-errors.ts` ignores it. The first is a request the APP made and did
  not catch — Safari raises it where Chromium says nothing, and the first run found three.
- **Push is NOT covered on WebKit.** This WebKit build offers `PushManager` and then never
  answers `getSubscription()`, freezing the page — the player's Today, on its second visit, once
  the service worker is there. It read for an hour as the app freezing on an iPhone.
  `e2e/coverage.ts` takes `PushManager` away on that engine. Real Safari answers the call; the
  real-phone push test is still owed.

**A RUN KILLED INSIDE AN ORGANIZER-FROM-NOTHING SPEC POISONS THE NEXT ONE.** Those specs
(`organizer-medal`, `organizer-entry` and their kin) make a club the app names after the PERSON,
not the fixture's mark. Stop a run inside one and the next run's standing fixture deletes the
organizer — their address carries the mark — and leaves the club, with a tournament on it that
still lists that address as its organizer. The next fresh organizer is therefore sent straight to
that tournament instead of being asked for a first one, and every such spec waits out its whole
timeout on a form that never appears. Six minutes each, and it reads as the app. Since
2026-10-11 `teardownOrganizer` finds the club through the tournament as well; if those specs all
time out together on "create your first tournament", look for an orphan club before the code.

**Reading a change in the browser: bust the URL, or you will read the old page.** Navigating to a
URL the browser has already visited serves it from cache, so `innerText` shows the render from
before the edit. On 2026-09-07 that reported a fix as missing three separate times — twice after
a dev-server restart, once on `/live`, which ALSO has its own server-side board cache and so has
two independent ways of handing back something stale.

The tell is that a `fetch(url, { cache: "no-store" })` of the same page contains the string the
rendered DOM does not. That is not a bug in the fix; that is two caches doing their job.

So: append a throwaway query (`?bust=1`) when navigating to check a change, or assert against a
no-store `fetch`. And note the failure is not symmetrical — a stale read can also show a string
you have just DELETED, which is the direction that ends with "already fixed" written on something
that is not.

**AFTER THE ROUND CODE, A SPEC PICKS A GROUP AND CONFIRMS IT (2026-11-04).** `/play` no longer lists
every player: a match round lists each match as one group (with its tee time off a published tee
sheet), a stroke round with a published sheet lists the sheet's groups, and only a stroke round with
no sheet still lists names. Whatever is tapped is said back once — "You're keeping Group 3: …" with
"Yes, that's my group" (a name: "Yes, that's right") and "No, go back" — and in a group of somebody's
own cards the scorer then picks whose. A phone that confirmed a group for a round is not asked again
(`thq-play-kept:<round>` in its storage), so a spec that re-enters on the same context sees no
question. Press it through `keepCardOf(page, name)` in `e2e/keep-on-play.ts`, which reads which list
the round drew rather than assuming it. A match opened by its group signs the phone in as the
match's first player, so a spec reads the card's heading as the match ("A vs B", side A first,
whoever holds it), never as the player whose name it typed.

THE DOORS (sprint 2A, 2026-11-05). A sign's link can name its group: `/play#ABCD-EFGH.t3` (a tee-sheet group) or
`.m<match id>`, read by `linkFromHash` (`code-format.ts`), and opens the CONFIRMATION of that group, not the
list, so a spec that scans a group link looks for the "You're keeping …" heading first and `playGroups` at count
0. A phone also remembers the group it confirmed in a tournament (`thq-play-last:<event>`, the people in it):
in the next round it is offered first as "Last time: …" with the list behind **Not my group**, so a spec that
re-enters a LATER round on the same context meets that button before the list — `e2e/round-code-doors.spec.ts`
presses both, with `e2e/doors-fixture.ts` for its club. `/play/board` is the code holder's board
(`e2e/play-board.spec.ts`, all three visibility settings). A QR in the Print kit is now an `<a>` around the
`svg.pk-qr`, and its modules are the one `svg.pk-qr > path`; the mark in its centre has paths of its own, so
count modules with the child combinator, never `svg path`.

A SEGMENTED CONTROL'S RADIO IS PRESSED, NEVER CHECKED (found 2026-11-05, sprint 1). `.seg-opt input` and `.radio input`
are `opacity: 0; width: 0; height: 0` (`design-system.css`), so `getByLabel("X won").check()` or
`getByRole("radio", { name }).check()` returns at once when X is ALREADY chosen (the test passes for the wrong
reason) and waits for ever for a visible radio when it is not (the test hangs). Press the label and then see it
chosen: `await pressRadio(radio)` from `e2e/press-radio.ts` (label click, then `toBeChecked()`), or
`getByText("X won", { exact: true }).click()` then `expect(radio).toBeChecked()`.
`src/lib/__tests__/seg-opt-radios-are-pressed-not-checked.test.ts` refuses a `.check(` on any locator that reaches a
radio (by role, by `input[type="radio"]`, or by the words of a `.seg-opt` label); real checkboxes are untouched.

**A PAGE HAS TWO ALERTS ONCE THE APP REFUSES SOMETHING (2026-11-14).** Next draws its own
`<div role="alert" id="__next-route-announcer__">` on every page, so `page.getByRole("alert")` — or the
same on anything made by `.newPage()` — matches two elements and strict mode fails the step, after
every step before it has passed. It reached CI twice in one night (#1123's owner-finance spec, #1125's
guest-link spec), each written by an engineer who could not run Playwright. Find a page's refusal by its
own element and role — `p`, `div` or `span[role="alert"]`, e.g. `page.locator('[role="alert"]:not(#__next-route-announcer__)')` — or better by its text with `.filter({ hasText })`; inside a card,
section or dialog locator the plain role is fine. `src/lib/__tests__/no-page-wide-alert-locator.test.ts`
refuses the page-wide form.

- **A press right after a save lands before the redraw (Firefox, 17 Nov).** A server action writes the row, then the
  page is redrawn with the new data; a database poll or the card's own "goes through" line is true BEFORE that
  redraw. Playwright's click checks the button is stable, then presses where it was; if the redraw then moves it (a
  sentence above appears, or a two-line sentence becomes one) the press falls on text and the handler never runs, with
  no error. Two specs failed this way on Firefox in nightly 44124418761 (`seasons.spec.ts` "Start another season",
  `organizer-knockout-report.spec.ts` "Change result") and passed on the four nightlies before. Before pressing a
  button the previous press may have moved, wait for the SCREEN's answer (the next button's name, the sentence that
  changes), not for the database row.

## Judge a press when the server answers, not after a guess

`waitForLoadState("networkidle")` belongs to the document load and does not re-arm for a client-side
`router.push`, so a fixed wait plus `networkidle` reads a slow RSC answer as "nothing happened". Anything that
decides a press did nothing must first wait for the navigation requests it started (`watchNavigations` in
`e2e/navigation-settle.ts`, bounded, an unanswered one reported as its own failure). Test it with a delayed
fake, as `crawl-waits-for-a-navigation-to-answer.test.ts` does.

## A stub never answers when a service worker is awake (WebKit)

`page.route(...)` / `context.route(...)` sees only the requests the browser's own network stack makes. On
WebKit a registered service worker makes fetches itself, so the stub never answers: the real server does, and the
test reads the real answer as the stub's. **Signature:** the spec passes or fails on the app's real response while
the stubbed branch (the 500, the stalled script, the delayed save) never happens; Chromium and Firefox are green and
only the WebKit project differs. **Rule:** a spec that stubs requests blocks service workers (`serviceWorkers:
"block"` in its `browser.newContext({...})` options, or `test.use({ serviceWorkers: "block" })` for the `page`
fixture; `test.use` does NOT reach a context made with `browser.newContext`), and keeps a control that counts the
requests the stub answered (`stubbed > 0`) so a stub that never fired fails instead of passing. Enforced for the
first half by `src/lib/__tests__/e2e-stubs-block-service-workers.test.ts` (B100): any spec with `.route(` and no
`serviceWorkers: "block"` fails.

## A phone folds sections: open through the page object, locate inside the section (G1)

On a phone (`max-width: 767px`; the `phone` project is a Pixel 5, 393px) the kit's `SectionFold`
(`src/components/setup/SectionFold.tsx`, its section marked `data-section="<key>"`) folds every section but the
ones the caller keeps open. A control inside a folded section is `display: none`, so a press on it fails on the
phone project only (R9a). Open it through the page object's opener
(`openSection(key)`, which calls `openFold(line)` in `e2e/console/index.ts`: click only when `aria-expanded="false"`,
then assert `"true"`), then find the control INSIDE the section the opener returns, never from `page`. A screen's
phone-folded parts use `SectionFold`, never a home-made toggle. Any OTHER disclosure (a menu, a round's head, "Customize this round")
is opened with `openDisclosure(line)` beside it: reading `aria-expanded` and then clicking loses the click before
hydration, so nothing in `e2e/` does that (B169, `section-fold-ready-and-one-opener.test.tsx`, with an exempt list that may only shrink). And a `@redesign` block must press something that
writes and look again after (`redesign-specs-press.test.ts`).

## A test that crosses the club's midnight

A spec that opens a committee correction (`makeCommitteeCorrection`) near the club's midnight loses it: the real action ends it at `endOfClubDay`, and CI's club has no zone, so that is 00:00 UTC. The rounds lock came back mid-test (PR 1202, `team-allowance.spec.ts`: Save on "Scores that count" read disabled for 300 s). `makeCommitteeCorrection` now pushes any zz correction with under 10 minutes left out by 6 h (`correctionEndKeptOpen`); a spec that writes its own correction uses `openCorrectionFor`. Held by `fixture-correction-crosses-midnight.test.ts`.

The same midnight takes a day of play away. A `score-day` line makes the event Live until 00:00 at the club and no longer: `play-suspended.spec.ts` wrote it once at 23:59 and opened the tee sheet at 00:00:07, which read Between rounds with no Suspend play (PR 1874's CI, 24 Dec 2026). A spec that says "played today" writes `dayOfPlayLines` (`e2e/day-of-play.ts`): one open round has today, a second has the club's next day. Held by `fixture-day-of-play-crosses-midnight.test.ts`.

## Never `networkidle`

Never `page.waitForLoadState("networkidle")`: the service worker (sw.js) keeps the network busy, so it never settles (four CI failures on 23 Nov 2026). Wait on a visible element or `expect(page).toHaveURL(...)`. Held by `no-networkidle.test.ts`: none in a `@redesign` block, and a ratchet (`NETWORKIDLE_CAP`) on the rest.

## A refusal is in view when the page has SETTLED, not at the first instant

`toBeInViewport()` straight after a refusal is visible passes before the "Locked" banner (or a late card) is drawn above it, so a refusal pushed below the fold was seen once instead of every run (J12; `tournament-access.spec.ts:230`). Ask after the shift: `inViewOnceTheLockIsDrawn(refusal)` in `e2e/refusal-in-view.ts` waits for `#scope-lock-banner`, two frames, then reads the rect, before the banner's own move 1.2 s later. `bringIntoView` (`src/lib/bring-into-view.ts`) is what keeps the answer yes; the unit guard is `a-refusal-is-in-view-when-the-page-settles.test.ts`.

**`window.scrollY` MAY BE FRACTIONAL; `scrollHeight` IS ROUNDED (2 Dec 2026).** Firefox 159 clamped the bottom of a 30947.816 px page to `scrollY` 27947.816, so `top + 3000 >= scrollHeight` never became true and the slice loop in `e2e/landing-legible.spec.ts` ran until the 30 s timeout (nightly G91-1, five tests). A loop that scrolls to the end must also stop when the browser refused to go as far as asked (`top < want`), and must fail in words, not time out, if it passes the page height.

## Firefox 159 "Page crashed" on a second world's read of a named element (B183, 2 Dec 2026)

Playwright 1.65.x's Firefox (build 1572) dies with signal 11 when one element is read through `ariaLabelledByElements` from the utility world and then the main world, which is what a name-based `getByRole` or `getByLabel` does on a page holding any `aria-labelledby`. The main-world calls are `allInnerTexts`, `allTextContents`, `evaluateAll`, `locator.evaluate` and `toHaveJSProperty`. Read such a locator with `innerTextsOf(locator)` (`e2e/firefox-two-worlds.ts`) or `toHaveAttribute`; drop the helper when Playwright is on 1.66 (Firefox 1575+). Mozilla bug 2090055; Playwright issues 43967 and 44135. `src/lib/__tests__/playwright-workarounds-tripwire.test.ts` goes red when the lockfile reaches 1.66 and lists every workaround site (file:line): re-test without them, then remove or keep with evidence. Not a retry, not a quarantine: the nightly's 9 "Page crashed" were this, in `owner-console`, `rounds-timeline` and `tee-sheet-replace`.

It came back on 25 Dec 2026, in three new specs, because this was written and not held: a pull request's own checks have no Firefox, so the nightly met them first, after the merge. Now `firefox-main-world-reads-are-not-added.test.ts` holds each file at the number of such reads it had (a new file has none). For what is not drawn as text (the options of a closed list, a cell's `textContent`) use `textContentsOf`; for a measurement, `boundingBox`.
