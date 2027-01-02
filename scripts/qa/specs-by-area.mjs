/**
 * WHICH BROWSER TESTS BELONG TO WHICH PART OF THE APP — the manifest a TARGETED round is cut from.
 *
 * The QA & Test Lead with the testing panel, 2026-11-01, on evidence: of eleven recent NOT CLEAN
 * rounds, eight failed in the area the change touched (two of those seen only by the screen-wide
 * sweeps), three outside it with none shown to be caused by the change, and one was the machine. So a
 * change of "function in one area" (TIERS in layers.mjs) runs that area's specs and scenarios PLUS
 * the screen-wide sweeps that found those two (ALWAYS_ON), instead of every spec; the full suite
 * still runs every night, and a commit that merged on a targeted round waits for a clean nightly
 * before production, as a core one does (`nightlyWait` in deploy-rules.mjs).
 *
 * FAIL-SAFE. `targetFor` in layers.mjs targets a change only when EVERY file it touches is either
 *   - a "function in one area" file that an area below names (`paths`), all of them in ONE area, or
 *   - an e2e spec that area lists, a unit test (`*.test.ts`, `src/lib/__tests__/`), or words.
 * Anything else — core, a shared component no area names, money or handicap arithmetic, `prisma/`,
 * `.github/`, `scripts/qa/`, an e2e helper, package files, the front door, a file nobody names — and
 * the change gets the full round it got before this file existed. A file missing from here is a
 * full round, never a smaller one: add an area only for code you can say belongs to it alone.
 *
 * `qa-framework.test.ts` holds this to the disk: every path and spec listed exists, every spec in
 * e2e/ is in an area, in ALWAYS_ON or in FULL_ONLY (so a new spec cannot be forgotten by targeting),
 * and an area whose specs read dates or zones visits all six countries.
 *
 * A pattern is a prefix ending in `/`, an exact path, or has one `*` inside a path part (as TIER_RULES).
 */

/**
 * WHAT EVERY TARGETED ROUND RUNS, whatever the area — at the viewports the full round runs them at
 * (the suite's three sizes, and the iPhone and Firefox layers', which run them in place of the whole
 * suite). Besides these specs a targeted round keeps, unchanged, every `pr` layer that runs a FIXED
 * list: the text-box crawl, the every-screen walks abroad, in an American club and on another day,
 * and Safari's and the iPad's screen layers (SCREEN_SPECS). And the reach check, held to the area's
 * own actions (merge.mjs).
 */
export const ALWAYS_ON = [
  // The smoke set in a browser: every screen opened as every kind of person, a 5xx or a thrown page a failure.
  "e2e/everything.spec.ts",
  // The console crawl: every dropdown, choice and tick-box changed, saved and read back (its four shares).
  "e2e/every-control.spec.ts",
  // Every server action called by somebody who may not.
  "e2e/every-action-vs-a-stranger.spec.ts",
  "e2e/a11y.spec.ts",
  "e2e/fonts.spec.ts",
  // Layout and legibility.
  "e2e/layout.spec.ts",
  "e2e/error-screen-way-back.spec.ts",
  "e2e/legible.spec.ts",
  "e2e/nothing-is-covered.spec.ts",
  "e2e/touch.spec.ts",
  // The console sweep (J51): every screen on the organizer's menu, setting up and live, at 320: no sideways
  // scroll, a reason beside every greyed control, one primary to a row or card. A ratchet
  // (e2e/console-sweep-known.json); Chromium's small phone only, and it skips itself everywhere else.
  "e2e/console-sweep.spec.ts",
  // The same sweep as an ASSISTANT (the club role that runs the day and may not reshape the tournament):
  // the screens the assistant's menu offers, the same three rules; its known lines are "assistant-…" in the same file.
  "e2e/console-sweep-assistant.spec.ts",
  // The control on "form controls changed by a test" (scripts/e2e-coverage.mjs): the hook is on every
  // context of every spec (e2e/coverage.ts), so its proof runs with whatever specs a round keeps.
  "e2e/form-controls.spec.ts",
  // The inventory's wider world: the same figure measured at desktop width, for a medal and for a knockout (a measure, judges nothing).
  "e2e/form-controls-reach.spec.ts",
  // The text-box crawl. It runs as its own layer (`text-boxes`, below), and skips itself in the suite's
  // run exactly as it does in a full round's, so listing it here changes nothing but the bookkeeping.
  "e2e/every-text-box.spec.ts",
];

/** The layer of a round, beside the suite, that every targeted round keeps as it is: the text-box crawl. */
export const ALWAYS_ON_LAYERS = ["text-boxes"];

/**
 * The areas. `specs` are run in place of the whole suite; `scenarios` are SCENARIOS keys (layers.mjs)
 * played as well; `dateSensitive` puts all six countries in the round; `actions` are the server-action
 * files whose reach is held to reach-baseline.json in a targeted round.
 */
export const AREAS = {
  // Swept 2026-11-01 (the Operations/Reliability Lead's review of #982): every file listed here is
  // imported by nothing outside its area's own paths (`outsideImporters`, held by qa-framework.test.ts).
  // Taken out on that sweep, and so FULL rounds now: BracketClient, BracketModePicker,
  // ThirdPlaceControl, bracket-visibility; services/print-kit; lib/owner (core: sign-in-gate reads it);
  // services/early-list; RoundAvailability, RoundDaySetup, RoundExpiryBanner, RoundReadyCard,
  // RoundVenue, actions/round-day, actions/round-expiry; EnterButton, WithdrawButton, lib/registration,
  // services/registration, services/waitlist, actions/enter; TeeSheetPrint, actions/pairing,
  // services/pairing; EventReport, FinalReport, ReportRecapEditor, ReportTie, lib/report/,
  // services/event-report, services/final-report, services/event-report-sections; MessagesClient,
  // AnnouncementCard, AnnouncementList, FoldedAnnouncements, services/messaging, services/announcements,
  // actions/messaging, actions/draft-message; and the whole commentary area.
  bracket: {
    name: "Brackets and knockouts (the Bracket screen)",
    // BracketFlights.tsx left this list when Tee times & draw mounted it (R9c): a file imported outside its area is in no area.
    paths: ["src/app/(app)/bracket/", "src/components/BracketReports.tsx"],
    specs: [
      "e2e/bracket-sections.spec.ts",
      "e2e/organizer-knockout.spec.ts",
      // Fix group 4 (12 Dec 2026): a plate tie, completing before the Final, a finalist and a champion disqualified.
      "e2e/a-knockout-is-not-over-until-the-final.spec.ts",
      // G1 addendum (13 Dec 2026): a qualifier disqualified for his card, the round closed again, the next player in.
      "e2e/a-disqualified-qualifier-and-the-draw.spec.ts",
      // 20 Dec 2026: the knockout's day arrives, and a medal card is corrected on it: the pairings on both screens.
      "e2e/the-knockout-draw-stays.spec.ts",
      // 23 Dec 2026: a draw owed a check after a correction met a busy tournament: the line and Check the draw, for staff alone.
      "e2e/a-draw-owed-a-check.spec.ts",
      // 20 Dec 2026: how many go through is changed once the draw is out: the answer on three screens, and the refusal.
      "e2e/who-goes-through-on-a-published-draw.spec.ts",
      // 22 Dec 2026 (G4): a cut made again after the field was divided: the close refused, Divide again, the close taken.
      "e2e/a-cut-made-again-holds-the-draw.spec.ts",
      // 24 Dec 2026: the only player of a flight is recorded as its winner without a match, and that is taken back.
      "e2e/flight-of-one.spec.ts",
      "e2e/organizer-knockout-flights.spec.ts",
      // 28 Dec 2026 (F2): a NET knockout in three flights, off rated tees: each player reads the strokes the Rules give.
      "e2e/a-net-knockout-says-the-strokes.spec.ts",
      "e2e/organizer-knockout-report.spec.ts",
      "e2e/knockout-flights-adjust.spec.ts",
      "e2e/leaderboard-views.spec.ts",
      "e2e/leaderboard-places-and-default.spec.ts",
      "e2e/draws-and-play-offs.spec.ts",
      "e2e/knockout-opens-on-its-question.spec.ts",
      "e2e/the-draw-prints.spec.ts",
    ],
    scenarios: ["e"],
    // organizer-knockout-report.spec.ts reads the club's clock beside a report (24 Dec 2026).
    dateSensitive: true,
    actions: [],
  },
  "print-kit": {
    name: "The print kit",
    paths: ["src/app/(app)/print/", "src/components/print/", "src/components/print-face.ts", "src/app/actions/print-kit.ts"],
    specs: ["e2e/print-kit.spec.ts", "e2e/print-kit-fits.spec.ts", "e2e/print.spec.ts"],
    scenarios: [],
    // It prints the day and the tee times.
    dateSensitive: true,
    actions: ["src/app/actions/print-kit.ts"],
  },
  owner: {
    name: "The owner console",
    paths: [
      "src/app/owner/",
      "src/components/OwnerAccounts.tsx",
      "src/components/OwnerClubPlan.tsx",
      "src/components/OwnerDiscounts.tsx",
      "src/components/OwnerLimits.tsx",
      "src/components/OwnerOffers.tsx",
      "src/components/OwnerTabs.tsx",
      "src/components/OwnerPricing.tsx",
      "src/components/OwnerDemoClub.tsx",
      "src/components/OwnerCatalogue.tsx",
      "scripts/export-catalogue.ts",
      "src/lib/domain/catalogue-load.ts",
      "src/lib/services/catalogue-load.ts",
      "src/app/actions/owner.ts",
    ],
    specs: ["e2e/owner-console.spec.ts", "e2e/owner-catalogue-load.spec.ts", "e2e/owner-console-refusals.spec.ts", "e2e/go-live-switch.spec.ts", "e2e/interest.spec.ts", "e2e/demo-club.spec.ts"],
    scenarios: [],
    // The demo club replays its days.
    dateSensitive: true,
    actions: ["src/app/actions/owner.ts"],
  },
  interest: {
    name: "The early list (/interest)",
    paths: ["src/app/interest/", "src/components/InterestForm.tsx", "src/app/actions/interest.ts"],
    specs: ["e2e/interest.spec.ts", "e2e/early-list-says-free-no-card.spec.ts"],
    scenarios: [],
    dateSensitive: false,
    actions: ["src/app/actions/interest.ts"],
  },
  rounds: {
    name: "Rounds and formats (the Rounds screen)",
    // SidePanel.tsx is not listed: HowThisWorks uses it outside rounds, so it is shared ground now.
    paths: ["src/app/(app)/stages/", "src/components/StagesClient.tsx", "src/components/rounds/", "src/components/RoundTeamScoring.tsx", "src/components/RoundsTimeline.tsx", "src/lib/rounds-timeline.ts"],
    specs: [
      "e2e/organizer-rounds-screen.spec.ts",
      // B152-c: one competition or a season, asked where the rounds are made, changed on Rounds, followed by the board.
      "e2e/one-competition-or-a-season.spec.ts",
      // H5 F1: a medal week in a Stableford season: told on Rounds, its own result on the board, the week sheet and the report.
      "e2e/a-season-with-a-medal-week.spec.ts",
      "e2e/stages-scoring-setup.spec.ts",
      // R4: the redesigned Rounds & formats says its lock once, and draws no control a lock would refuse.
      "e2e/rounds-locked-once.spec.ts",
      // RD-08: the redesigned card: a standard medal read whole, one condition changed and kept, a round's one Save, the cut fixed, a scored round corrected.
      "e2e/rounds-card-calm.spec.ts",
      // The new event rooms held to what they say: an assistant's next job, where "Close Round 1" opens, the bin at 834, a team cup from the list.
      "e2e/the-new-rooms-keep-their-word.spec.ts",
      // The timeline and its side panel, behind `?view=timeline` (the rehaul's step 1 guards).
      "e2e/rounds-panel.spec.ts",
      // The two presses that do not wait for their answer (J51).
      "e2e/presses-that-are-not-awaited.spec.ts",
      // Step 2, "Course day": the guided "Needs you", the four sections, the docked panel.
      "e2e/rounds-timeline.spec.ts",
      // State machine PR 5c (J16): the timeline's chip and "Needs you" lead say what the dashboard says, at every step.
      "e2e/status-timeline.spec.ts",
      "e2e/rounds-and-formats.spec.ts",
      "e2e/round-date-and-viewing-as.spec.ts",
      "e2e/round-day.spec.ts",
      "e2e/round-allowance.spec.ts",
      "e2e/team-allowance.spec.ts",
      "e2e/team-board-unknown-figures.spec.ts",
      "e2e/round-handicap.spec.ts",
      // H13 5 and 6: a new index over a nine-hole one, on Members (the file again) and in the round. Doubled once.
      "e2e/a-nine-hole-index-is-doubled-once.spec.ts",
      // Lane N, PR A: a player with no handicap index in a net round — the note on Entries, the band, Give by keyboard.
      "e2e/no-handicap-net-round.spec.ts",
      // State machine PR 7b (J12): a round's format, allowance and delete judged by what they would invalidate.
      "e2e/round-changes-after-scores.spec.ts",
      // …and a scored round's tees drawn shut with the reason on Score entry and Tournament details (round G594-1).
      "e2e/tees-shut-once-frozen.spec.ts",
      // N6f (the Golf Product Lead, 22 Dec): the tournament's tees changed while a medal is under way, at 320px and at a desk:
      // taken, the started round keeping its tees, the answer in the ruled words and the strokes on Score entry.
      "e2e/a-started-medal-keeps-its-tees.spec.ts",
      // QA gate 1 of #1373: "Who keeps the card" (set on this screen) on two phones — the card moves while the keeper's save is
      // answering; the old keeper is told it follows, never "not saved" for a stored hole, and takes the card back.
      "e2e/follower-told-the-truth.spec.ts",
      // FC2: a Single match set to first against second draws nobody from a shared 2nd, and names the tie.
      "e2e/a-seeded-final-waits-on-a-shared-place.spec.ts",
    ],
    // Every scenario builds its rounds through this screen.
    scenarios: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"],
    dateSensitive: true,
    actions: [],
  },
  registration: {
    name: "Registration and entry (the Entries screen and the entry form)",
    paths: [
      "src/app/(app)/registration/",
      "src/app/register/",
      "src/components/RegistrationClient.tsx",
      "src/components/EntryTermsCard.tsx",
      "src/components/RegisterClient.tsx",
      "src/components/DisqualifyPanel.tsx",
      "src/components/WithdrawnList.tsx",
      // The Entries room's own pieces around those three.
      "src/components/players/AddPlayers.tsx",
      "src/components/players/EntriesCustomise.tsx",
      "src/components/players/EntriesFolds.tsx",
      "src/components/players/EntriesLine.tsx",
      "src/components/players/EntriesRoom.tsx",
      "src/components/players/EntryFile.tsx",
      "src/components/players/FieldList.tsx",
      "src/components/players/FieldRow.tsx",
      "src/components/players/FieldRowMore.tsx",
      "src/components/players/PendingRow.tsx",
      "src/app/actions/register.ts",
      "src/app/actions/disqualify.ts",
    ],
    specs: [
      // Day-of field changes (PR A): withdraw, put back, a late entry and its flight, after launch.
      "e2e/day-of-field-changes.spec.ts",
      // B174: the flight picker on Entries names each flight's tees.
      "e2e/entries-flight-tees.spec.ts",
      // B166: the staff handicap box's blur refusal waits for the press that left it.
      "e2e/a-staff-handicap-refusal-waits-for-the-press.spec.ts",
      // State machine PR 7a (J12): a late entrant after the draw — a round robin's needs a flight, a knockout's is a reserve.
      "e2e/field-changes-after-the-draw.spec.ts",
      "e2e/entry-needs-approval.spec.ts",
      "e2e/entry-terms.spec.ts",
      // The Entries room (page 80, section 7): two taps, a lost answer, a row that stands still, several removed, 200 players.
      "e2e/entries-room.spec.ts",
      // The Flights room (page 81, section 7): a moved player keeps his line, a draw is asked about before it is made again, tees by flight.
      "e2e/flights-room.spec.ts",
      // Page 84: the Courses room pressed as a secretary presses it (two taps on Verify card, a removed course's spot, a refused card, 30 courses at 320).
      "e2e/courses-room.spec.ts",
      // The same room in a hurry, on a poor signal and by two people: lost answers, a card changed meanwhile.
      "e2e/courses-room-held.spec.ts",
      "e2e/disqualified-and-reinstated.spec.ts",
      "e2e/organizer-requires-a-phone.spec.ts",
      "e2e/enter-from-the-club-list.spec.ts",
      // A card a member can enter is never behind a season line (the Golf Product Lead, 18 Dec 2026).
      "e2e/next-season-is-entered-from-the-list.spec.ts",
      "e2e/organizer-entry.spec.ts",
      "e2e/public-links-and-removals.spec.ts",
      "e2e/members.spec.ts",
      // The no-email player identity, PR 1: Member or Guest (not a club member) on Add and in the CSV.
      "e2e/add-a-member-or-guest.spec.ts",
      // B137-b: a refused add says why and never "Saved"; the next one that works says Saved.
      "e2e/refused-entry-never-says-saved.spec.ts",
      "e2e/import-marks-member-or-guest.spec.ts",
      // K4-A (draft #1678, rulings of 27 Dec): a phone and a mobile column both filled are refused on Entries and Members, one empty is read and said, and a semicolon file names the handicap it could not read.
      "e2e/import-refuses-a-doubled-column.spec.ts",
    ],
    // Members enter from their own phones in the society's Stableford.
    scenarios: ["a"],
    // An entry closes on a day, and the day is the club's.
    dateSensitive: true,
    actions: ["src/app/actions/register.ts", "src/app/actions/disqualify.ts"],
  },
  "tee-sheet": {
    name: "The tee sheet",
    paths: ["src/app/(app)/foursomes/", "src/components/FoursomeMaker.tsx", "src/components/PairingRequests.tsx", "src/components/PlaceInGroup.tsx", "src/app/actions/tee-sheet.ts", "src/lib/domain/tee-sheet-manual.ts", "src/lib/domain/late-group.ts", "src/lib/services/tee-sheet-locks.ts", "src/components/ReplacePlayer.tsx", "src/lib/domain/tee-sheet-replace.ts", "src/lib/services/tee-sheet-replace.ts", "src/components/teetimes/", "src/lib/domain/find-a-player.ts"],
    specs: [
      "e2e/organizer-teesheet.spec.ts",
      // UX-2: the room's hint, "How this works" and the hint going once the draw is saved (also takes the pictures).
      "e2e/room-hint-how-this-works.spec.ts",
      // Find a player on Tee times & draw, as the starter on a phone (R9a): four of its seven states.
      "e2e/find-a-player.spec.ts",
      // Groups made by hand in the Tee times room, a swap, a lost signal, and a late entry who starts a group.
      "e2e/groups-by-hand.spec.ts",
      "e2e/play-with.spec.ts",
      // Day-of field changes (PR B): put one late entry in a group with room, DNS, the late-entry cutoff.
      "e2e/day-of-tee-sheet.spec.ts",
      // A shotgun for more than 144 is warned about, never refused, and no start label repeats (B103).
      "e2e/shotgun-over-144.spec.ts",
      // Move one player or a whole group on a saved sheet, and the league week's: a draft, one Save.
      "e2e/tee-sheet-moves.spec.ts",
      // R9a gate 1 F1: the new screen on a completed tournament: one Locked banner, a stale Save refused where pressed.
      "e2e/tee-times-on-a-completed-event.spec.ts",
      // Replace a player in a slot with a member or a guest: a no-show, a cancellation (B43).
      "e2e/tee-sheet-replace.spec.ts",
      // A group of five is refused at Save and at Publish in one sentence; four, four and one publishes.
      "e2e/tee-sheet-five-ball-refused.spec.ts",
      // S4: Publish to players sends the saved sheet with the one press; taken back, the times go and the event stays live.
      "e2e/publish-to-players.spec.ts",
      // QA 81.5: two desks on one saved sheet: one publishes it, the other's draft is refused and the player keeps their time.
      "e2e/two-desks-and-one-tee-sheet.spec.ts",
      // Cut A (event-first, 15 Nov): the members list asked for at the draw, and offered on Entries.
      "e2e/members-asked-at-the-draw.spec.ts",
      // 20 Dec: the whole roster entered with one press (how many, who is left out, no signal), and a new tournament from Home.
      "e2e/whole-roster-in-one-press.spec.ts",
      // U0 (8 Dec): the STANDARD set-up, New event to the tee sheet published, counted against its ceiling, and the
      // event it made checked: every player timed, the standard tees and 95%, a score on the board, the locks.
      "e2e/standard-setup-under-ten.spec.ts",
      // 12 Dec: the preview walk on a phone, create to delete, with a picture of every step.
      "e2e/preview-walk-on-a-phone.spec.ts",
    ],
    scenarios: [],
    // Tee times are read on the club's clock.
    dateSensitive: true,
    actions: ["src/app/actions/tee-sheet.ts"],
  },
  reports: {
    name: "Reports (the Reports screen)",
    paths: ["src/app/(app)/reports/", "src/components/ReportsClient.tsx", "src/components/PrintReportButton.tsx", "src/components/AttendanceReport.tsx", "src/lib/services/attendance-report.ts", "src/components/results/"],
    specs: [
      "e2e/final-report.spec.ts", "e2e/organizer-knockout-report.spec.ts", "e2e/a-finished-cup-shows-its-points.spec.ts", "e2e/a-finished-board-offers-the-report.spec.ts", "e2e/report-rich.spec.ts", "e2e/share-card-ties.spec.ts", "e2e/report-settings.spec.ts",
      // FC1: a round that is its own competition names the countback winner on the report and the player's result lines.
      "e2e/a-round-line-names-the-countback-winner.spec.ts",
      // B65: who the final report names as a round's winner (the full card, the better table, never a withdrawn player).
      "e2e/round-winner-names-the-full-card.spec.ts",
      // R12: a round is closed where the cards are (the entry page has no area of its own), at a club a day ahead of the server's.
      "e2e/closed-round-refuses-a-tap.spec.ts",
      "e2e/closing-a-round-where-the-cards-are.spec.ts",
      // 29 Dec 2026, the January score release: what a hole with no score costs, on the row of the card to be approved, open and closed.
      "e2e/a-hole-with-no-score-says-its-cost.spec.ts",
      // The same release: the question before a close and before the results are final names the cards it closes over.
      "e2e/a-close-names-the-cards-it-closes-over.spec.ts",
      // B113: a round nobody has played is asked before it closes, and a match round counts matches.
      "e2e/closing-a-round-nobody-has-played.spec.ts",
      "e2e/closing-team-cup-and-tap-rounds.spec.ts",
      // 18 Dec: a league held on a match-play round by one match still out, closed from the event home at 320 and 393 px.
      "e2e/closing-a-match-round-with-one-out.spec.ts",
      // B106: the dashboard card's Close Round n follows its room to Score entry.
      "e2e/closing-from-the-status-card.spec.ts",
      // B186: the dashboard's knockout line (a reported result) follows its room to Score entry.
      "e2e/needs-you-now-knockout-line-follows-score-entry.spec.ts",
      // The same door from the status card, and What's next entering ANOTHER event on its round (`/stages@close`).
      "e2e/whats-next-close-follows-score-entry.spec.ts",
      // S3: the home's head says "<event> · <phase>", and a waiting event is a quiet line that says the same day as the card.
      "e2e/home-head-says-the-phase.spec.ts",
      // K7 H2: the new Home has one filled press, in its Dock, and Publish opens its box from there (a phone; the engineer's preview).
      "e2e/home-one-press.spec.ts",
      // R12 gate 1 F3 and F4: the archive's words on Score entry; no currency figure on Results before completion.
      "e2e/score-entry-and-results-gate-one.spec.ts",
      // S5b: Score entry shows the card first on a phone (hole 1 on the first screen at 393x851, tools after the card, no sideways scroll at 320).
      "e2e/score-entry-card-first-on-a-phone.spec.ts",
      // J8 and J9 (9 Dec): the run day (two paper cards in, Round 1 closed) and the finish (results final, two prizes awarded), counted.
      "e2e/secretary-run-day.spec.ts",
    ],
    scenarios: [],
    // A report writes the event's dates.
    dateSensitive: true,
    actions: [],
  },
  player: {
    name: "The player app (not its card or its money)",
    paths: [
      "src/app/(player)/me/page.tsx",
      "src/app/(player)/me/events/",
      "src/app/(player)/me/calendar/",
      "src/app/(player)/me/help/",
      "src/app/(player)/me/rules/",
      "src/app/(player)/me/board/",
    ],
    specs: [
      "e2e/player.spec.ts",
      "e2e/player-round.spec.ts",
      "e2e/player-one-screen.spec.ts",
      // Page 83, build A: the player's new frame behind its switch (one bar, the name opens, Play suspended held over the tabs).
      "e2e/player-frame.spec.ts",
      // 2 Jan 2027: the new look takes its second-tap rows (Forget me on this phone, Confirm my card, Certify my card), at 393 and 320.
      "e2e/player-frame-second-taps.spec.ts",
      // 2 Jan 2027 (QA 95.5 b): the deciding hole of a round code's match, and a tap again where it stood as "Enter another round code" comes up.
      "e2e/round-code-match-over-a-second-tap.spec.ts",
      // Page 88: the player's Board in the new frame (a score and a new line under an open working, the round's row, 320 wide).
      "e2e/player-board-calm.spec.ts",
      "e2e/player-help-search.spec.ts",
      "e2e/player-words.spec.ts",
      "e2e/player-calendar.spec.ts",
      "e2e/my-season.spec.ts",
      "e2e/slow-page.spec.ts",
      "e2e/shared-phone.spec.ts",
    ],
    scenarios: [],
    // The calendar is days.
    dateSensitive: true,
    actions: [],
  },
  messages: {
    name: "Messages and announcements (the organizer's screens)",
    paths: ["src/app/(app)/messages/", "src/app/(app)/announcements/", "src/components/AnnouncementsClient.tsx", "src/components/messages/"],
    specs: ["e2e/messages.spec.ts", "e2e/messages-to-a-flight.spec.ts", "e2e/messages-and-availability-pictures.spec.ts", "e2e/announcements.spec.ts", "e2e/organizer-announcements.spec.ts"],
    scenarios: [],
    dateSensitive: false,
    actions: [],
  },
  "setup-questions": {
    name: "The setup questionnaire (/new — a few questions to a reviewed draft)",
    // Its pure rules (`domain/setup-questions.ts`) and its writer (`createTournament` in actions/tournament.ts)
    // are shared ground, read by the create action, so a change there is a full round.
    paths: ["src/app/new/", "src/components/SetupQuestions.tsx"],
    specs: ["e2e/setup-questions.spec.ts", "e2e/a-knockout-is-for-single-players.spec.ts"],
    scenarios: [],
    // The first day is the club's next Saturday, counted on the club's clock.
    dateSensitive: true,
    actions: [],
  },
  guide: {
    name: "The organizer's guide screen",
    paths: ["src/app/(app)/guide/", "src/components/GuideSearch.tsx"],
    specs: ["e2e/guide.spec.ts"],
    scenarios: [],
    dateSensitive: false,
    actions: [],
  },
};

/**
 * Specs no area claims: they run in every FULL round and every nightly, and in no targeted round.
 * Shared ground (boards, scoring, money, handicaps, cups, leagues, access, sign-in, the front door),
 * where a change is never targeted anyway — or a check of the test harness itself.
 */
export const FULL_ONLY = [
  // UX-1: the delight bar's shared checks, proved to fail (controls), on the redesign's first screens, and with motion on (the test harness itself).
  "e2e/the-bar.spec.ts",
  "e2e/the-bar-controls.spec.ts",
  "e2e/the-bar-motion.spec.ts",
  "e2e/the-bar-first-response.spec.ts",
  // P17: a future round's tee time is shown to the entered player (the player's Today: shared ground).
  "e2e/a-future-rounds-tee-time-is-shown.spec.ts",
  // Hard cases before the cure (22 Dec): P1 a free club is told its closing day on its own calendar; P2 a casual round
  // scored late keeps its day; D19-LAST-ADMIN the only Admin of a club with no Commissioner is kept (plans, play, club staff: shared ground).
  "e2e/a-free-event-names-its-closing-day.spec.ts",
  "e2e/a-casual-round-scored-late-keeps-its-day.spec.ts",
  "e2e/a-clubs-last-admin-is-kept.spec.ts",
  // J39/J40 PR 1: a guest takes full part by a personal player link, no email and no app (access and sign-in: shared ground).
  "e2e/a-guest-takes-full-part.spec.ts",
  // J39/J40 PR 2: a guest in messages and notices, by who-key (messaging and push: shared ground).
  "e2e/a-guest-in-messages.spec.ts",
  // J39/J40 PR 3: player link slips printed at the desk, reprinted new, replaced after a lost sheet (access: shared ground).
  "e2e/player-link-slips.spec.ts",
  // J39/J40 PR 3B: a guest enters themselves on the one sign-up link and is approved at the desk (registration: who gets in).
  "e2e/guest-enters-on-the-link.spec.ts",
  // J39/J40 PR 3B: the secretary approves and declines guests (a name clash, auto mode, a gross-only event), and the guest's own
  // path (the budget, refusals beside the press, a lost answer and Try again) (registration: who gets in).
  "e2e/guest-entry-approval.spec.ts",
  "e2e/guest-entry-the-guests-path.spec.ts",
  // B96: a guest whose device mint is refused (alarm standing, the network's twelve spent) is told in words beside the button (registration: who gets in).
  "e2e/guest-mint-refused.spec.ts",
  // Security review 9 Dec: on a shared phone, after Forget, the next guest’s waiting card never shows the last guest’s code, by soft navigation, Back or a second tab (registration: who gets in).
  "e2e/a-shared-phone-never-shows-the-last-guests-code.spec.ts",
  // B97: held then live, the public board, the event page and the share picture name no waiting guest and count none (registration: who gets in).
  "e2e/live-shows-no-guests-at-go-live.spec.ts",
  // One code box (plan row 4c, cut 1): either code in either box, one sentence for every wrong one (access: shared ground).
  "e2e/one-code-box.spec.ts",
  "e2e/a-lapsed-club-cannot-close-a-round.spec.ts",
  "e2e/a-lapsed-club-is-read-only.spec.ts",
  "e2e/a-new-device-is-confirmed.spec.ts",
  "e2e/a-refusal-stays-put.spec.ts",
  "e2e/a-tie-at-the-cut.spec.ts",
  "e2e/access.spec.ts",
  "e2e/account.spec.ts",
  "e2e/account-contact-support.spec.ts",
  "e2e/an-address-is-proved.spec.ts",
  "e2e/a-course-not-found-is-entered-by-name.spec.ts",
  // PR 1559: a course typed by hand takes its town from the zip (stubbed), the town and street typed are saved, and no page may ask for a location.
  "e2e/a-course-typed-by-hand-takes-its-town-from-the-zip.spec.ts",
  "e2e/the-password-hint-is-on-every-form.spec.ts",
  // An archived tournament's console, read-only in one place: the layout's wrapper, on every screen.
  "e2e/an-archived-tournament-is-read-only-in-one-place.spec.ts",
  // J26: an away week's halved match on the away card — leaderboard, week sheet, match record. Leagues: shared ground.
  "e2e/an-away-halve-on-the-away-card.spec.ts",
  "e2e/boards-by-the-rules.spec.ts",
  // B188: a casual-shaped cup's page draws the cup's settings itself, never a pointer to a Rounds screen that draws none.
  "e2e/casual-cup-settings-pointer.spec.ts",
  "e2e/casual-round-kept.spec.ts",
  "e2e/casual-round.spec.ts",
  "e2e/club-course.spec.ts",
  "e2e/clubhouse-and-event-page.spec.ts",
  "e2e/club-record.spec.ts",
  // The Club settings room (behind its switch): rows 6 and 12 of its design are in its own spec (every subject saved and read back; a logo kept
  // under a second tap, in both looks); row 14 walks the older specs of Club settings in both looks (`CLUB_SETTINGS_LOOKS`, e2e/console/clubSettings.ts).
  "e2e/club-settings-room.spec.ts",
  "e2e/club-settings-tabs.spec.ts",
  "e2e/club-settings-words.spec.ts",
  // Intl S3: each new date line and currency picked on Club settings and read back (fr-CA, en-CA, en-NZ, en-AE, th-TH, KRW).
  "e2e/intl-lines-in-club-settings.spec.ts",
  "e2e/club-staff.spec.ts",
  "e2e/club-theme.spec.ts",
  "e2e/code-event-no-mobile.spec.ts",
  "e2e/commentary.spec.ts",
  // State machine PR L (B95): every offer-side money control (skins, side games, contests, money mode, a player's side game) refused in words once completed; the ledger still works; Reopen gives it back.
  "e2e/completed-offers-refuse-in-words.spec.ts",
  "e2e/completing-asks-about-unplayed-rounds.spec.ts",
  "e2e/contest-sponsor.spec.ts",
  "e2e/country-words.spec.ts",
  "e2e/course-cards-and-venues.spec.ts",
  // H4 (13 Dec): a round moved takes its matches, a net match is scored off the one venue, a corrected venue works the result again.
  "e2e/where-a-match-is-played.spec.ts",
  // RD-04: which tees a course is played from, said once on Courses: kept, refused once deleted, read-only to a guest organizer.
  "e2e/standing-tees.spec.ts",
  // RD-39: publishing refused while nobody chose the tees (the event's, then a round's at another course), chosen from the way out, published.
  "e2e/publish-needs-tees.spec.ts",
  // Publish asks course (23 Dec): a tournament that keeps no set, a round naming no course: refused at the press, answered under Course, published; a round added once live says it cannot take scores yet (24o-6).
  "e2e/publish-asks-a-rounds-course.spec.ts",
  // The golf ruling of 19 Dec: a round with no course takes no first score and says where to choose one; one scored with none is put right from Home; a closed round in the way is opened first.
  "e2e/a-round-with-no-course.spec.ts",
  "e2e/course-lookup-on-event.spec.ts",
  "e2e/course-lookup-refusals.spec.ts",
  // P-COPY-CARD hard cases: a card corrected with "Keep those results", then Copy last event: the copy is drawn on the corrected card;
  // and the course then removed: the copy has no course, and its Event details asks for one.
  "e2e/a-copied-event-plays-todays-card.spec.ts",
  // D22-TAKE-AS-CHECKED hard case: Check source, the card saved in a second tab, then Take the directory's card: refused, the other tab's card kept.
  "e2e/taking-the-directory-card-changes-only-the-card-judged.spec.ts",
  // RD-06 (14 Dec): the create in the new look: four answered lines with their sources, one Change, one button, the plan limit said first.
  "e2e/create-an-event-in-the-new-look.spec.ts",
  // Page 87 (1 Jan 2027): the club home (/choose) in the new look: each row opens its own event, the create under its own row, one way out said twice, 320.
  "e2e/club-home-calm.spec.ts",
  // 2 Jan 2027 (QA 93.1): the club home's presses that leave, and a tap again where each stood, followed onto the next screen: it meets no Sign out that takes one tap.
  "e2e/club-home-a-second-tap-as-it-leaves.spec.ts",
  // Rulings 6, 13 and 14 (14 Dec): a club at one tournament at a time makes a knockout and is refused a second medal, a knockout with no bracket is refused at Publish, and a season on its When line.
  "e2e/plan-limit-long-events.spec.ts",
  "e2e/dashboard-day.spec.ts",
  "e2e/deleting-for-good.spec.ts",
  "e2e/dialog.spec.ts",
  "e2e/discount-code.spec.ts",
  "e2e/event-setup-calm.spec.ts",
  // A press lands on the event its screen shows, or on none (two tabs, an event deleted elsewhere); the event's days are kept as picked and its round moves with them.
  "e2e/right-event-right-dates.spec.ts",
  // D19-UNTOUCHED-BOX hard cases (22 Dec 2026, to the Golf Product Lead's ruling): a box nobody typed in never puts an old figure over another tab's, a figure typed over one nobody saw is refused once, a lost answer resent is Saved (prizes, a member's index, the event's course and days, entry terms).
  "e2e/a-box-nobody-typed-in-sends-nothing.spec.ts",
  // #1895 hard cases (23 Dec 2026): a decision stored and its answer lost, the first choice put back, is the organizer's own change, not another screen's (Event setup's format, Players & scoring's tee policy).
  "e2e/a-lost-save-put-back-is-the-organizers-own.spec.ts",
  // D19-UNTOUCHED-BOX, the second read (23 Dec 2026): after a look-again refusal the box nobody typed in shows the club's figure and only the typed part travels (Money's expense, the tees, the course card); a split chip's press is sent; a rename sends no par, an edit no round, description or category nobody touched.
  "e2e/an-untouched-box-takes-the-clubs-figure-after-a-refusal.spec.ts",
  // W4: a player in two live events taps an alert about the one that is not open: that one opens, or they are told they are not in it; holes not yet sent stay.
  "e2e/alert-opens-its-event.spec.ts",
  // A set-up press that fails (no signal, the answer lost, signed out, the event deleted) says so beside it and keeps what was typed; Create twice makes one event.
  "e2e/a-failed-press-keeps-the-screen.spec.ts",
  // The words of a refusal are inside the phone's window with nothing over them, beside what was pressed: Manage on a deleted event, a handicap that is no number, a Start that is shut.
  "e2e/a-refusal-is-seen-where-it-was-pressed.spec.ts",
  // R3 gate 1 F3, RD-07: the courses refused as busy are said over their Save and store nothing.
  "e2e/event-venue-refusal-is-said-where-pressed.spec.ts",
  // The five refusals that were drawn off the screen: the Publish box on a phone, a season's rules, Members (its form on every width, and a row).
  "e2e/a-refusal-is-by-its-press.spec.ts",
  // The worlds the shared fixture lacks: a second theme, a cut set not made, an assistant, a finished cup, three flights (J52).
  "e2e/fixture-states.spec.ts",
  // The card, the public board and the handicap working: shared ground, as honest-card and boards-by-the-rules.
  "e2e/every-figure-explains-itself.spec.ts",
  "e2e/faq-blocks.spec.ts",
  "e2e/flight-board.spec.ts",
  "e2e/formats-agree.spec.ts",
  "e2e/front-door.spec.ts",
  "e2e/handicap-body.spec.ts",
  "e2e/honest-card.spec.ts",
  // F-CARD-1: a page loaded again while a hole's save is still on its way loses neither that hole nor the next one.
  "e2e/own-card-reload-keeps-the-hole.spec.ts",
  // H9: a score stays with its round, its match and its player, when the next one comes up, a result is sent, or a phone is put away.
  "e2e/the-phone-keeps-each-round-and-match.spec.ts",
  // F-SAMEDAY-36: both rounds today and one player never comes: the desk follows the field, each player his own card, and no score crosses.
  "e2e/two-rounds-on-one-day.spec.ts",
  "e2e/hydration-recorder.spec.ts",
  // Somebody who only plays says so at sign-up: no club is made, and they land on Events.
  "e2e/i-play-i-dont-run-a-club.spec.ts",
  // The form controls no test changed, the most important first: handicap type, two stakes, the scoring picker, a selection — each changed, its effect read.
  "e2e/important-controls-are-changed.spec.ts",
  // A league pair that did not turn up, said on its match and read off the table (ruling 7, 14 Dec 2026).
  "e2e/a-pair-that-did-not-turn-up.spec.ts",
  // 29 Dec 2026, held for later: Score entry without Import scores and a typed card saved; League settings without play-offs, and the table deciding.
  "e2e/cards-are-typed-and-the-table-decides.spec.ts",
  // A league week nobody has drawn: a card typed is refused in words, at three sizes, and goes in on the match after the draw.
  "e2e/a-league-week-not-drawn-takes-no-card.spec.ts",
  "e2e/interclub-draw-the-week.spec.ts",
  "e2e/interclub-league.spec.ts",
  "e2e/joining-a-club-refusals.spec.ts",
  "e2e/joining-a-club.spec.ts",
  "e2e/namesake-notice.spec.ts",
  "e2e/kind-change-asks-about-money.spec.ts",
  "e2e/kitty.spec.ts",
  "e2e/landing-demo-doors.spec.ts",
  "e2e/landing-legible.spec.ts",
  "e2e/landing-screens.spec.ts",
  // F-WALK-2/3: the Tournaments list's delete question and the landing page's Sign in land inside the screen, phone and desktop.
  "e2e/walk-faults-land-on-the-screen.spec.ts",
  "e2e/launch-reads-setup.spec.ts",
  "e2e/league.spec.ts",
  // B03: the lifecycle stepper (behind ?stepper=1), the dashboard's button and the folded line agree at every step of a two-day medal.
  "e2e/lifecycle-stepper.spec.ts",
  // Ajay 6 Dec: the track, What's next, the status card and the primary button name ONE job at set up, ready, upcoming, live, round closed and final.
  "e2e/one-answer-every-state.spec.ts",
  // Ajay 6 Dec, item 3: the same one answer in a knockout, a club league and a team cup (the swapped-surface control runs with it).
  "e2e/one-answer-families.spec.ts",
  // Console structure, step 2: the menu follows the stepper's four stops (behind ?stepper=1); every address the old menu offered is still offered and opens.
  "e2e/lifecycle-menu.spec.ts",
  // RD-15: the organizer's desktop frame (building rooms only): moving by the rail, Switch event, More, Suspend play under the bar, the height above a room, 1024 to 1920.
  "e2e/console-frame.spec.ts",
  // RD-16: the organizer's phone frame (building rooms only): More and the phone's Back button, the tabs by phase, Publish from the Now line, one dock on the tabs, 320px.
  "e2e/phone-frame.spec.ts",
  // State machine PR 5a: each Teams & pairs control and each team round's pricing Save, pressed once on a stale screen after setup locked — refused in words, never thrown.
  "e2e/locked-sides-refuse-in-words.spec.ts",
  // State machine PR 5b: the rest of the app's locked controls (details, entry terms, flights, rounds, clear scores), pressed once each on a
  // stale screen — refused in the scope's words — and the committee correction opened, used and closed, on the record.
  "e2e/locked-setup-refuses-in-words.spec.ts",
  // F1 part 2: a phone showing an old round-code match card keeps what another phone saved and is refused a hole both changed.
  "e2e/match-card-stale-phone.spec.ts",
  // A match sent off the 10th in a shotgun, kept on a player's phone: over at 5&4 on the 5th there and on Score entry (12 Dec).
  "e2e/a-match-off-the-tenth-is-won-on-the-fifth.spec.ts",
  // 27 Dec 2026: Confirm result refused on a match that is not over (the desk, and its player), and a desk that had not seen a confirmation asked
  // before its hole takes it off (Keep the confirmed result, Change it, the line in Recent changes).
  "e2e/a-match-is-confirmed-when-it-is-over.spec.ts",
  "e2e/match-kept-by.spec.ts",
  // n13: a final drawn again while phones and Score entry show the old one (refused in words, one press to open it, Got it), and a card the
  // club will never take, found after its match is gone, never sent again (the round code and My match).
  "e2e/a-final-drawn-again.spec.ts",
  "e2e/a-card-kept-on-the-phone.spec.ts",
  // A hole entered with no signal, the final drawn again without its player: shown over "no match", sent once, the club told, Got it (both doors).
  "e2e/an-unsent-score-finds-the-club-after-a-new-draw.spec.ts",
  "e2e/match-play-rules.spec.ts",
  "e2e/match-results.spec.ts",
  // N4: the organizer clears a scramble round on its own Score entry (side cards, the freeze), and a finished round is refused in words (scoring and handicaps: shared ground).
  "e2e/clear-round-side-cards.spec.ts",
  // A Nassau's three matches against a hand-worked table: overall closed early, a halved nine, an abandoned card (money final only).
  "e2e/nassau-by-the-rules.spec.ts",
  // A member scores from the cart sign signed out, with or without an email on the list (J39/J40: the guest link must not change it).
  "e2e/members-still-score-from-the-qr.spec.ts",
  // A player's /me/money shows a decided Nassau front nine live ("settled so far", one stake) while the back and overall are open (money: shared ground).
  "e2e/me-money-shows-a-settled-nassau-live.spec.ts",
  // A four-ball medal's pots wait for the secretary to close the round: a player types the last card, corrects it after a lost signal, and the money follows (money: shared ground).
  "e2e/a-sides-money-waits-for-the-close.spec.ts",
  // A closest to the pin everybody is in, on a round kept on one card per side: closed, it holds the stake of every side that played (money: shared ground).
  "e2e/a-sides-card-counts-for-its-side.spec.ts",
  "e2e/money-nav.spec.ts",
  "e2e/named-side-bet.spec.ts",
  // D19-UNTOUCHED-BOX piece D (SB-L, SB-F4): a player's start over a game that arrived after her form was drawn says where to change it, as a link; a game she is not shown gives her form nothing.
  "e2e/a-start-over-a-standing-game-says-where-to-change-it.spec.ts",
  // A group's game is settled before its first score: a stake typed over it afterwards is refused in words where it was typed, and the card drawn again is greyed (money: shared ground).
  "e2e/a-groups-game-is-settled-before-its-first-score.spec.ts",
  "e2e/net-without-tees-says-so.spec.ts",
  // Lane N PR A with state machine PR 9a: no handicap index in a net round - the launch dialog names the player first (plain event, league).
  "e2e/no-index-warning-in-the-launch-dialog.spec.ts",
  "e2e/offline.spec.ts",
  "e2e/old-addresses.spec.ts",
  // State machine PR 8 (J14): a row A045 moved keeps what members saw, launches like any other, and is copied without its old word.
  "e2e/old-setting-up-rows-keep-their-word.spec.ts",
  "e2e/one-name-in-play.spec.ts",
  "e2e/one-prize-per-player.spec.ts",
  "e2e/one-setting-up-step.spec.ts",
  "e2e/organizer-championship.spec.ts",
  "e2e/organizer-cup.spec.ts",
  "e2e/organizer-medal.spec.ts",
  "e2e/organizer-scramble.spec.ts",
  "e2e/organizer-stableford.spec.ts",
  "e2e/organizer-tees.spec.ts",
  "e2e/organizer.spec.ts",
  // The round-code holder's board (2026-11-05): all three visibility settings; /live stays the privacy line.
  "e2e/play-board.spec.ts",
  "e2e/play-suspended.spec.ts",
  // Work plan row 0b (14 Nov): a member's and a guest's first hole, MEASURED — screens, presses, characters, seconds
  // (one JOURNEY line each). Shared ground: sign-in, the player link, the card and the board at once.
  "e2e/player-journey.spec.ts",
  // C2a (11 Dec): a member's one-press pad: key sizes, the first answer within 100 ms, the read-back, a score put right.
  "e2e/one-press-score-pad.spec.ts",
  // N-PK2, N-PK3 (12 Dec): Picked up taken back and holed in the same figure is a score; the desk's Full card puts a wrong X right.
  "e2e/stableford-pick-up-is-marked.spec.ts",
  // C2b (11 Dec): a group's card on one phone: 72 presses for four, a double tap is one score, no key moves, offline, refused, a pick-up.
  "e2e/group-score-pad.spec.ts",
  // 23 Dec: two holes kept for a partner with no signal, the partner moved to another group meanwhile: the club has them, or the scorer is told.
  "e2e/a-partner-moved-keeps-the-holes.spec.ts",
  // 23 Dec: scores kept for a player moved out of the group: what the scorer is told, the desk's notice and line, a hidden sheet, a second player on the phone.
  "e2e/scores-for-a-player-no-longer-in-the-group.spec.ts",
  "e2e/pot-on-the-scores.spec.ts",
  // Walk A (6 Dec): an award waits for play to be over, and a completed event says why its offer controls are shut; two amounts typed in a row are both kept.
  "e2e/a-prize-waits-for-the-result.spec.ts",
  // 14 Dec: two level for first: the secretary says who won the play-off in the Make results final box, and the board names them.
  "e2e/a-play-off-for-first.spec.ts",
  // 14 Dec: a final names its winner: each flight's own final, nobody first, and the committee names the title.
  "e2e/each-flight-has-its-own-final.spec.ts",
  // A board kept from players is kept on every screen, a member not in the event sees none of its money, and leaving a club ends every event seat.
  "e2e/a-private-board-is-private.spec.ts",
  "e2e/pace-of-play-clubs-clock.spec.ts",
  // A save whose answer is lost is never called Saved or Not saved: a prize amount, a casual handicap, a knockout result, the Entry terms (QA gate of #1850).
  "e2e/a-lost-answer-is-never-called-saved.spec.ts",
  "e2e/prize-amounts-keep-what-was-typed.spec.ts",
  // A prize goes to whoever the result says (a Final, a cup session, a flight over two courses), and its line follows its flight.
  "e2e/prize-lines-by-the-result.spec.ts",
  // 28 Dec: a card corrected on Score entry after the round is closed: the scored prizes ask for their winner again, nearest the pin stands, and the list is in the corrected order.
  "e2e/a-card-corrected-after-close-takes-the-prize-back.spec.ts",
  // 20 Dec: the phone turned while a prize amount is typed: both layouts show what was typed, stored or said, and the old amount is never sent.
  "e2e/a-prize-amount-typed-as-the-phone-is-turned.spec.ts",
  // 1 Jan: the Prizes & side games room: nothing moves under the thumb, a figure with no signal is kept, and finished it reads.
  "e2e/prizes-room.spec.ts",
  // 2 Jan 2027: the room's owed rows: a pot's winner waits for the round, an assistant on a finished event, Money's link to the pots, a refusal in a shut fold.
  "e2e/prizes-room-owed-rows.spec.ts",
  "e2e/prizes.spec.ts",
  // How many times a casual round's screen, the step to it and the organizer's dashboard read the database; two people at once (every screen: shared ground).
  "e2e/reads-per-draw.spec.ts",
  // B137-c: a refused prize amount stays said and never has Saved beside it (F2 of #1270).
  "e2e/refused-prize-amount-never-says-saved.spec.ts",
  // B32: "Results are ready" on the secretary's What's next after a completion, its press lands on the Share card, Reopen takes it away (the home: shared ground).
  "e2e/results-ready-on-whats-next.spec.ts",
  "e2e/roster-handicap-and-field.spec.ts",
  "e2e/roster.spec.ts",
  "e2e/round-code-before-the-script.spec.ts",
  // 27 Dec 2026: a stake typed on Prizes while the page's script is still on its way is stored with one Enter, on a phone.
  "e2e/a-stake-typed-before-the-script.spec.ts",
  "e2e/round-code-box-starts-empty.spec.ts",
  "e2e/round-code-certify-and-result.spec.ts",
  "e2e/round-code-decided-match.spec.ts",
  // The doors into a group (2026-11-05): a group link, and the group a phone remembers across a tournament.
  "e2e/round-code-doors.spec.ts",
  "e2e/round-code-four-ball-side.spec.ts",
  // A net foursomes side's shots on the tap card, and a match on its own tees (9 Dec 2026).
  "e2e/round-code-foursomes-side-shots.spec.ts",
  // The cup's wrong card (18 Oct), pressed the new way: code, group, one confirmation, side B credited.
  "e2e/round-code-keeps-a-group.spec.ts",
  "e2e/round-code-on-3g.spec.ts",
  "e2e/round-code-reissued.spec.ts",
  "e2e/round-code-sign.spec.ts",
  // Share beside Copy on the Round Codes section: the sheet, and the clipboard fallback.
  "e2e/round-code-share.spec.ts",
  // One scorer per group and the other side's check, pressed through the actions' own endpoints until phase 2's /play buttons (2026-11-04).
  "e2e/scoring-by-group-server.spec.ts",
  // The same, PRESSED on two phones (2026-11-05, phase 2): keep, follow, take over, a stale phone refused in words, hand back, the other side confirms, a dispute held off the board.
  "e2e/scoring-by-group-phones.spec.ts",
  // QA's scoring-group gate, case D (20 Dec 2026): a confirmed match re-scored on a corrected card waits again, and a course left for later gives its strokes.
  "e2e/scoring-group-follow-walks.spec.ts",
  // The committee expert, first test (12 Dec 2026): the desk corrects a hole while a phone is still sending, both orders, on the group scorer's partner card and a player's own card.
  "e2e/expert-committee-first.spec.ts",
  "e2e/seasons.spec.ts",
  "e2e/secretary-back-after-a-week.spec.ts",
  "e2e/secretary-copy-last-event.spec.ts",
  // A copy asks whether it counts for the club's season (19 Dec 2026), at 320, 393 and 1280 px.
  "e2e/copy-asks-its-season.spec.ts",
  "e2e/secretary-first-event.spec.ts",
  "e2e/security.spec.ts",
  "e2e/seo.spec.ts",
  "e2e/setup-checklist-outlives-the-field.spec.ts",
  "e2e/shared-costs.spec.ts",
  // D19-BILL-SPLIT hard cases (22 Dec 2026): a bill split by percent is split as typed, refused in words when it is not 100%.
  "e2e/a-bill-split-by-percent-is-split-as-typed.spec.ts",
  "e2e/side-bet-named-winner.spec.ts",
  "e2e/side-game-renamed.spec.ts",
  "e2e/sides-and-splits.spec.ts",
  "e2e/skins-pot.spec.ts",
  // 25 Dec 2026: a second skins game started from the first one's card, and whose list the names go into, desk, phone and 320px.
  "e2e/skins-card-holes.spec.ts",
  "e2e/slow-signal-scoring.spec.ts",
  // 24 Dec 2026: a score typed as the save before it is answered stays on a match's full card, and is at the club.
  "e2e/a-typed-figure-stays.spec.ts",
  // 27 Dec 2026: two people gave one hole a score, and the question is on the screen of whoever is asked (a match by strokes and by holes, a casual round, a side at the desk); Certify as another phone fills the last hole.
  "e2e/a-question-comes-into-view.spec.ts",
  // 19 Dec 2026: a score or a signature refused while the card is open (finished, approved, withdrawn, deleted, signed out) says why; two phones on one hole are asked.
  "e2e/a-refused-signature-says-why.spec.ts",
  // 6 Dec 2026: staff save a card they read before a phone saved a hole: the phone's hole survives, the same hole on both is chosen, never overwritten.
  "e2e/stale-card-save.spec.ts",
  // C0 (12 Dec 2026): a figure typed on the full card replaces the score held: a 3 over a 2 is never a 23.
  "e2e/full-card-typed-scores.spec.ts",
  // The player expert (12 Dec 2026): a Stableford on two phones with a lost signal, and a four-ball card at the desk (scoring and money: shared ground).
  "e2e/expert-player.spec.ts",
  // A062 slice 1 (QA gate 1 of #1721): a Best Ball member's score saved on Score entry lands, shows on reload, and begins only that side.
  "e2e/best-ball-card-saves.spec.ts",
  // N-C2C (23 Dec 2026): two sides' cards typed with no signal both come back when the page is opened again, and each reaches the club once.
  "e2e/kept-side-cards-come-back.spec.ts",
  // G571-4: a hole save replayed after the committee's sign-off is refused; a save lost to no signal does not strand the next tap.
  "e2e/stale-match-save.spec.ts",
  "e2e/a-save-held-on-the-way.spec.ts",
  // 24 Dec 2026: a result the desk cleared is not put back by a phone still showing it (a hole tapped on and off).
  "e2e/a-cleared-result-stays-cleared.spec.ts",
  // 19 Dec 2026: a score put back after its save's answer was lost is what the club holds (stroke card, casual round, side's card); a side drawn onto an open screen keeps its scores.
  "e2e/a-score-put-back-is-what-the-club-holds.spec.ts",
  "e2e/a-match-hole-put-back-on-a-phone-is-what-the-club-holds.spec.ts",
  "e2e/a-sides-score-put-back-is-what-the-club-holds.spec.ts",
  "e2e/a-side-drawn-later-keeps-its-scores.spec.ts",
  // 20 Dec 2026: a score said to be waiting is sent by the press the screen asks for, whoever is shown; a refused card is named with its reason.
  "e2e/a-score-left-unsent-is-sent-by-the-press.spec.ts",
  // 20 Dec 2026, rows B1 to B3: the same by round code (a reload, then signed), on a tapped match (confirmed at the desk), and after a second save that never arrived.
  "e2e/a-score-put-back-after-a-lost-answer.spec.ts",
  // 26 Dec 2026, cases 5 and 7 of the signed card: a certified card kept over the phone's own older score, both doors, that score landing after the choice and before it.
  "e2e/a-certified-card-and-a-late-score.spec.ts",
  // 27 Dec 2026: a score kept on a phone with no signal and a file the secretary imports meanwhile, both doors: asked about, kept or left, and a file that repeats the figure asks nothing of an open page.
  "e2e/an-imported-score-is-asked-about.spec.ts",
  // 26 Dec 2026, slice 2: Change my card on both doors (opened and certified again, no signal, a lost answer, a second phone asked), a card flagged after it was certified (cases 36, 42, 45, 50), and Score entry asking before it changes a certified card.
  "e2e/change-my-card.spec.ts",
  // 27 Dec 2026: Certify pressed while the last hole's save is out, both doors: a figure that comes with its answer is said and not certified, and with none the one press certifies.
  "e2e/certify-pressed-while-a-save-is-out.spec.ts",
  // 28 Dec 2026, launch check journey 6: a whole round by round code on a poor signal, with decimal indexes and figures by hand: eighteen holes as the signal comes and goes, Certify with no signal, her own line on the board; holes kept while the committee closes the round; the browser opened again on unsent holes.
  "e2e/a-round-by-code-on-a-poor-signal.spec.ts",
  // 19 Dec 2026: two phones on one match: a hole, a stroke, a Clear, a Confirm, a Dispute and a list approved from a screen that never saw the result change nothing and name it; a player's stroke kept with no signal, sent over the desk's result.
  "e2e/two-phones-one-match.spec.ts",
  // 19 Dec 2026: a hole tapped while another tournament is open in the same browser: kept on neither, said, put in by doing what it says, and no stroke on the wrong card (match round and medal).
  "e2e/another-event-open-while-scoring.spec.ts",
  // Lost scores Part 2, the hard cases (22 Dec): a late save, a tap while a hole saves, the tap after a lost Clear, staff cards with no signal.
  "e2e/lost-scores-part-2.spec.ts",
  // 31 Dec: the desk's match card stands still between a press and its answer, and a tap at an ordinary pace is kept for the side tapped.
  "e2e/a-tap-while-the-match-card-moves.spec.ts",
  // 1 Jan 2027: the player chosen before Score entry was live, or withdrawn while his card was open: no score goes on somebody else's card.
  "e2e/a-player-chosen-early-keeps-his-card.spec.ts",
  // 1 Jan 2027: the card scores are entered on in the new look: whose it is, the keys over the foot, an approved card read and reopened, a match.
  "e2e/the-card-scores-are-entered-on.spec.ts",
  // 1 Jan 2027: a card reopened in "Approve this round": two taps reopen nobody, no other player's press moves, a prize is named first.
  "e2e/reopen-moves-nothing.spec.ts",
  // Page 84 rows 1 and 2: Verify card tapped twice on one spot, and the spot of a removed course tapped again.
  "e2e/courses-today.spec.ts",
  // 1 Jan: and the card kept by tapping who won each hole, behind each of its six doors.
  "e2e/a-match-card-stands-still.spec.ts",
  // 1 Jan 2027, the whole class: a second tap on the spot of Mark settled (both screens), of a member removed and of an entry accepted stores nothing for the next person.
  "e2e/a-second-tap-takes-nobody-else.spec.ts",
  // 1 Jan 2027, the rows QA 80.1 wants seen on today's screens (pages 81 to 84): a second tap on a remembered spot of Prizes & side games (a tick-in, a removed prize).
  "e2e/prizes-two-taps.spec.ts",
  // 1 Jan 2027, QA 83.9: the press that asks first (Delete club, Withdraw, a concession) tapped twice on one spot, 250 ms apart: the armed yes must not take the second tap.
  "e2e/a-double-tap-never-answers-the-question.spec.ts",
  "e2e/staff-kept-cards.spec.ts",
  // The state machine's family walks (PR 3): the core lifecycle every tournament goes through.
  // PR 4: each action that now asks the machine, pressed once in the state it refuses (launch, complete, close a round, every door into scoring).
  "e2e/status-actions-refuse.spec.ts",
  "e2e/status-casual.spec.ts",
  "e2e/status-four-ball-match-board.spec.ts",
  "e2e/status-knockout-flights.spec.ts",
  "e2e/status-knockout.spec.ts",
  "e2e/status-league.spec.ts",
  "e2e/status-match.spec.ts",
  "e2e/status-round-robin-flights.spec.ts",
  "e2e/status-stableford.spec.ts",
  "e2e/status-stroke.spec.ts",
  "e2e/status-team-cup.spec.ts",
  "e2e/status-team-match-result-line.spec.ts",
  // The reach gap (2026-11-13): the buttons that ask an outside service (Stripe, a model, a course directory), pressed where a person
  // would, and a member's tee-time alerts turned on and off. Shared ground: plan, announcements, scoring, courses and Today at once.
  "e2e/switched-off-services-answer-in-words.spec.ts",
  "e2e/team-cup.spec.ts",
  // H10 (14 Dec 2026): a cup's pairs are read only on Teams & pairs, a new format asks before it clears the lineup, and a withdrawn player is not announced.
  "e2e/the-cup-lineup-has-one-door.spec.ts",
  "e2e/tee-time-alerts.spec.ts",
  "e2e/teams-and-pairs.spec.ts",
  "e2e/the-boards-agree.spec.ts",
  "e2e/the-bot-check-cannot-shut-the-door.spec.ts",
  "e2e/the-cut-a-round-is-played-for.spec.ts",
  // Hunt H7 (13 Dec): a round of pairs redrawn pair against pair and asked first, the flight winners drawn twice, a sheet saved before the cut refused at Publish.
  "e2e/the-next-round-is-for-those-who-play-it.spec.ts",
  "e2e/tournament-access.spec.ts",
  "e2e/tournaments-copied-switched-deleted.spec.ts",
  "e2e/typed-before-load.spec.ts",
  // Pictures for the UI sign of PR 1652 (My events empty, the casual exit, the player header at 393 and 320, light and dark): saves PNGs, asserts the ground painted and no sideways scroll.
  "e2e/ui-1652-screenshots.spec.ts",
  "e2e/week-sheet-after-the-cut.spec.ts",
  "e2e/weekly-sign-up.spec.ts",
  "e2e/weight.spec.ts",
];

/** What a spec that reads days, times or zones looks like: an area with one is `dateSensitive`. */
export const READS_DATES = /E2E_TZ|E2E_LOCALE|deadline|clubToday|timeZone|toLocaleDateString/;

/**
 * Everything wrong with a manifest against the disk, in words — [] when sound. Pure (the caller
 * hands in what is on disk), so the test can prove it SEES a fault by handing it one.
 *
 *   specsOnDisk   every `e2e/*.spec.ts` there is
 *   exists(path)  whether a file or folder is there
 *   source(path)  a spec's text (for READS_DATES)
 */
export function manifestProblems(m, specsOnDisk, exists, source) {
  const problems = [];
  const placed = new Set([...m.alwaysOn, ...m.fullOnly]);
  for (const [key, a] of Object.entries(m.areas)) {
    if (!a.paths.length) problems.push(`area ${key} names no paths`);
    if (!a.specs.length) problems.push(`area ${key} lists no specs`);
    for (const p of a.paths) if (!exists(p.endsWith("/") ? p.slice(0, -1) : p)) problems.push(`area ${key} names ${p}, which is not there`);
    for (const p of a.actions) if (!exists(p)) problems.push(`area ${key} holds the reach of ${p}, which is not there`);
    for (const p of a.actions) if (!a.paths.some((q) => p === q || (q.endsWith("/") && p.startsWith(q)))) problems.push(`area ${key} holds the reach of ${p}, which is not one of its paths`);
    for (const s of a.specs) {
      placed.add(s);
      if (!exists(s)) problems.push(`area ${key} lists ${s}, which is not there`);
      else if (!a.dateSensitive && READS_DATES.test(source(s))) problems.push(`area ${key} lists ${s}, which reads days, times or zones, so the area must be dateSensitive (all six countries)`);
      if (m.fullOnly.includes(s)) problems.push(`${s} is in area ${key} AND in FULL_ONLY`);
    }
  }
  for (const s of [...m.alwaysOn, ...m.fullOnly]) if (!exists(s)) problems.push(`${s} is listed, and is not there`);
  for (const s of m.alwaysOn) if (m.fullOnly.includes(s)) problems.push(`${s} is ALWAYS_ON and FULL_ONLY`);
  for (const s of specsOnDisk) if (!placed.has(s)) problems.push(`${s} is in no area, not ALWAYS_ON and not FULL_ONLY: a targeted round would not know whether to run it`);
  return problems;
}

/**
 * EVERY FILE AN AREA LISTS IS USED ONLY INSIDE THAT AREA — or a change to it is not a change in one
 * area at all. A component the dashboard, a public board or the player's layout also imports is shared
 * ground, and a targeted round of the area would not run the specs of the screens it reaches.
 * (The Operations/Reliability Lead's review of #982, 2026-11-01: the first sweep moved forty files out.)
 *
 *   files        every source file in src/ (not tests), as repository paths
 *   importers    Map: a source file → the files that import it
 *
 * Returns "area: file ← importer" for each import from outside the area's own paths. Pure, so the test
 * can prove it sees one by handing it a graph with one.
 */
export function outsideImporters(areas, files, importers) {
  const inside = (paths, f) => paths.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));
  const found = [];
  for (const [key, a] of Object.entries(areas)) {
    for (const f of files.filter((x) => inside(a.paths, x))) {
      for (const i of importers.get(f) ?? []) if (!inside(a.paths, i)) found.push(`${key}: ${f} ← ${i}`);
    }
  }
  return found;
}
