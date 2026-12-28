import { STANDARD_SETUP_KNOWN, type KnownFinding } from "./standard-setup-proof";

/**
 * THE JOURNEYS' CEILINGS AND TARGETS — the ratchet (work plan row 0b, step 3; Fable's budgets of 14 Nov,
 * `journey-budgets.md`). How to read a breach and what to do: `docs/claude/journeys.md`.
 *
 * CEILING  the measured figure, read off CI's `JOURNEY {…}` lines. Every journey has one. A journey
 *          OVER it fails CI ("this change added to the journey"); a journey UNDER it fails CI too ("lower
 *          the ceiling in the same pull request") — the counts are deterministic, so the ceiling is
 *          exactly the journey, and a step taken out cannot be quietly put back by a later change.
 *          A ceiling is raised only with a named ruling (who, when) written beside it.
 * TARGET   where the panel wants the journey to be, and what gets it there. Never asserted: it is
 *          printed beside the figure so the gap is in every run. A seconds target may be a promise
 *          above the ceiling (J2's ten minutes).
 *
 * Counted per journey (e2e/journey.ts): `screens` distinct paths, `visits` paths stood on in order,
 * `returns` visits minus screens (coming back to a screen already left), `presses`, `boxes` (text boxes
 * typed into, a date picked, a file chosen), `chars` (characters typed — text the journey's own spec
 * owns, one length whatever the project is called), and `seconds` at the panel's pace with the test's
 * own waits off the clock. Seconds have a ceiling only over and never under (they move with the
 * machine), and only where the panel set one.
 */

export type Counted = "screens" | "visits" | "returns" | "presses" | "boxes" | "chars" | "seconds";
export type Limits = Partial<Record<Counted, number>>;
export type JourneyBudget = {
  /** The measured figure. Required: a journey with no ceiling is held to nothing. */
  ceiling: Limits;
  /**
   * PER PROJECT, where a journey's figure differs by screen (U0, the QA gate of #1577: a phone opens the menu, a desk does
   * not, and an average is a lie). When present it GOVERNS: `ceiling` above is then the desk figure for reference only.
   * Keyed by Playwright project (`desktop`, `phone`, `small-phone`), or `<engine>-<project>` for another engine
   * (`webkit-phone`). `null`, or a project not named, is UNMEASURED: the walk prints its figures to be written here from
   * CI's first JOURNEY line, and is held to nothing until they are. Each figure, once written, names its run and sha.
   */
  ceilingByProject?: Readonly<Record<string, Limits | null>>;
  /**
   * THE SAME WALK ON THE NEW ROOMS, once they are on for everybody (UI/UX Lead, 28 Dec 2026): only the figures that differ from
   * `ceiling`, and none above it. Held both ways like any ceiling. The old rooms' figures go with the old rooms.
   */
  onTheNewRooms?: Limits;
  /** Where the panel wants it (Fable, 14 Nov). Printed, never asserted. */
  target: Limits;
  /** What reaches the target. */
  by: string;
};

export const JOURNEY_BUDGETS: Record<string, JourneyBudget> = {
  // J1. Measured on #1140 at 25a0ffa0 and 0a29c5e4, all three projects: 12 presses (the 13th on 74a2d6ed
  // was the spec's: "club" is already chosen on /choose from the sign-up), 5 screens over 6 visits (the
  // return is /choose after /roster), 9 boxes, 211 characters, 81–82 s. Seconds: Fable's 120.
  "secretary-first-event": {
    // Cut B (#1145): the create ends on Entries, so no Home and no "Entries" press: 11 presses, 4 screens,
    // 5 visits (/ → /choose → /roster → /choose → /registration).
    // Cut A (event-first, Ajay 15 Nov): no members step before the first event, so no "Add your members",
    // no "Add member" twice, no "Create your first tournament" back on /choose (the form is open where the
    // code lands), and the member's three boxes (name, address, index: 14 + 45 + 4 characters) are gone:
    // 7 presses, 3 screens over 3 visits (/ → /choose → /registration), 0 returns, 6 boxes, 148 characters.
    // A single round is already chosen (20 Dec 2026, cut E): 6 presses.
    // Desk-counted from the spec; CI's JOURNEY line confirms it.
    ceiling: { presses: 6, screens: 3, visits: 3, returns: 0, boxes: 6, chars: 148, seconds: 120 },
    target: { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 5, seconds: 70 },
    by: "cut D (the code submits itself: no Confirm, no code box); A, B and E (a single round already chosen) are in",
  },
  // J2. Measured on #1140 at 0a29c5e4, desktop: 24 presses, 8 screens over 10 visits, 2 returns
  // (/choose after /roster, /dashboard after /registration), 13 boxes, 216 characters, 130 s against a
  // pace floor of about 120 s. Route: / → /choose → /roster → /choose → /dashboard → /event → /stages →
  // /registration → /dashboard → /foursomes. Seconds: 180, as J1's 120 sits over its 81 (Principal
  // Engineer, 14 Nov); the ten-minute promise is the target, and the spec asserts it on its own.
  // Cut A (event-first, Ajay 15 Nov): the members step goes (4 presses, 3 boxes, 62 characters: 14 + 44 + 4,
  // and /roster with its return to /choose), and the eight members' file is chosen on Entries, where the
  // create lands (cut B), so the later sidebar press back to Entries and its return go too: 19 presses,
  // 7 screens over 7 visits (/ → /choose → /registration → /event → /stages → /dashboard → /foursomes),
  // 0 returns, 10 boxes, 154 characters. Desk-counted from the spec; CI's JOURNEY line confirms it.
  // S4 (Publish to players in one press, 12 Dec 2026): the walk goes from the round straight to Tee times & draw, where the one
  // press and its confirm save the draw on the screen, take it live and send the sheet. Gone: "Dashboard" in the sidebar,
  // "Save & publish" and "Publish the tee sheet": 16 presses, 6 screens over 6 visits (/ → /choose → /registration → /event →
  // /stages → /foursomes). Desk-counted from the spec; CI's JOURNEY line confirms it.
  // A single round already chosen on the create (20 Dec 2026): 16 → 15 presses, the rest as it was.
  "secretary-playable-event": {
    ceiling: { presses: 15, screens: 6, visits: 6, returns: 0, boxes: 10, chars: 154, seconds: 180 },
    // The create makes Round 1, so Rounds & formats is not visited: straight from Event details to Tee times & draw.
    // The event is one day, so the last day is not asked: one box fewer. Its lines each have a Save, so the presses are the same 15.
    onTheNewRooms: { screens: 5, visits: 5, boxes: 9 },
    target: { screens: 6, returns: 0, seconds: 600 },
    by: "console step 3 (the draw on one screen per round), row 6b (the day asked once), row 7, P4 (first score entry launches); cut A (no members step) is in; under ten minutes at the panel's pace",
  },
  // J3. Measured on #1140 at 25a0ffa0 and 0a29c5e4, desktop and phone alike: 3 presses (Create the copy,
  // Entries, Open entries), 2 screens, 1 box (the day), 14–16 s. Fable's desk estimate was 4 presses;
  // the measure already beats it, so the target is cut B's: one press fewer.
  "secretary-copy-last-event": {
    ceiling: { presses: 3, screens: 2, visits: 2, returns: 0, boxes: 1, chars: 0 },
    target: { presses: 2, screens: 2, visits: 2, returns: 0, boxes: 1, chars: 0 },
    by: "cut B (open entries where the copy lands: no Entries press)",
  },
  // J4, signed in. Measured on #1140 at 74a2d6ed, 25a0ffa0 and 0a29c5e4, all three projects.
  "player-member": {
    ceiling: { presses: 3, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    target: { presses: 3, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    by: "nothing: each press is the job (to the card, the score, the board); cut H is for the panel, not counted",
  },
  // J4, signed out on a browser not seen before. Measured on #1140 at 0a29c5e4, all three projects: 5
  // presses, 5 screens (/ → /choose → /me → /me/card → /me/board: the log-in passes through /choose on
  // its way to Today, by itself), 2 boxes. Characters: the spec's own address and password, 43 + 21.
  "player-member-signed-out": {
    ceiling: { presses: 5, screens: 5, visits: 5, returns: 0, boxes: 2, chars: 64 },
    target: { presses: 5, screens: 4, visits: 4, returns: 0, boxes: 2 },
    by: "the signed-in figure plus 2 presses and 2 boxes (address, password); the log-in goes straight to Today, not by /choose; never asked which event when one is on today",
  },
  // J5. Measured on #1140 at 25a0ffa0 and 0a29c5e4, phone: 21 presses (Start my card, 17 pad taps, the 8
  // typed into Other and Enter, Certify, the Board), 3 screens, 1 box and 1 character (the 8), 0
  // choosers, 77 s on one bar. Fable's 24 is already beaten (doubles are on the pad: one press); the
  // target left is the 8 off the pad: 0 characters.
  // C2a (11 Dec, the one-press pad): four over par is a key, so the 8 is the eighteenth pad tap in place of the box and
  // its Enter: still 21 presses (Start my card, 18 pad taps, Certify, the Board), 0 boxes, 0 characters. Desk-counted
  // from the spec; CI's JOURNEY line confirms it.
  "player-card-18": {
    ceiling: { presses: 21, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    target: { presses: 21, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    by: "nothing: each press is the job (to the card, eighteen scores, sign, the board); 0 choosers, 0 waits",
  },
  // J6. Measured on #1140 at 74a2d6ed, 25a0ffa0 and 0a29c5e4, all three projects.
  "player-guest": {
    ceiling: { presses: 4, screens: 4, visits: 4, returns: 0, boxes: 0, chars: 0 },
    target: { presses: 3, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    by: "cut G (on a day of play, Open my card opens the card)",
  },
  // J7 (J39/J40 PR 3B). A guest enters themselves by the poster's QR: the sign-up link, Enter as a guest, a name, Ask to
  // play, the waiting screen. The design's figure is "4 presses and about 12 characters" counting the phone's own scan and
  // open; the counter records those as a note (as J6 does for the player link), so the walk is 2 presses, 1 box and the
  // 10 characters of a name, over 2 screens (/register/<token> → /me, the waiting card). DESK-COUNTED from the spec, not
  // yet read off CI's JOURNEY line: the first CI run confirms it, and a mismatch is lowered or raised there, with the
  // figure, in the same pull request. No seconds ceiling until measured.
  "guest-enters-by-poster": {
    ceiling: { presses: 2, screens: 2, visits: 2, returns: 0, boxes: 1, chars: 10 },
    target: { presses: 2, screens: 2, visits: 2, returns: 0, boxes: 1, chars: 10 },
    by: "nothing: each press is the job (Enter as a guest, Ask to play); no email, no handicap and no inviter are required",
  },

  // J1 THROUGH THE ONE CREATE (R5, behind the Events switch; `secretary-first-event@redesign`). The kind, the first day and
  // the course are already answered, so the secretary presses none of them and does not type the name (it is pre-filled):
  // the same 6 presses as J1 since 20 Dec 2026, when a single round was chosen there too (Sign up, "A golf club or course", Create account, Confirm, Create
  // tournament, Open entries), the 6 boxes less the tournament's name is 5 (full name, email, password, the code, the
  // club's name) and the 148 characters less its 36 is 112, over the same 3 screens (/ → /choose → /registration). The
  // preview's own address of /choose is the same path, so it is not a visit. DESK-COUNTED from the spec, not yet read
  // off CI's JOURNEY line: the first CI run confirms it, and a mismatch is lowered or raised there, with the figure, in
  // the same pull request. The seconds are J1's own 120.
  "secretary-first-event@redesign": {
    ceiling: { presses: 6, screens: 3, visits: 3, returns: 0, boxes: 5, chars: 112, seconds: 120 },
    target: { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 5, seconds: 70 },
    by: "cut D (the code submits itself: no Confirm); the create itself asks nothing more of a first event than a club's name",
  },

  // J2 WITH THE REDESIGN SHOWN (R10b's key; `secretary-playable-event@redesign`): the one create answers the day, Round 1 on
  // it and how it is scored, so Event asks only the course, Rounds & formats is not visited, and Publish to players is
  // pressed on Tee times & draw, so Home is not visited either. 12 presses: Sign up, "A golf club or course", Create account,
  // Confirm, Create tournament, Import 8 players, "Event details" in the menu, the catalogue's course, Save, "Tee times &
  // draw" in the menu, "Publish to players" and its confirm (S4, 12 Dec 2026: 14 less "Save & publish" and "Publish the tee
  // sheet"; the one press saves the draw on the screen and sends it). 7 boxes: full name,
  // email, password, the code, the club's name, the members' file, the course. 121 characters: J1@redesign's 112 (its mark
  // and this one are both 22) and "Larchmere" (9). 5 screens over 5 visits: / → /choose → /registration → /event →
  // /foursomes. Against J2's 15 · 6 · 6 · 10 · 154. The build preview's own address of the screen a press landed on is the
  // same path, so not a visit. DESK-COUNTED from the spec, not yet read off CI's JOURNEY line: the first CI run confirms
  // it, and a mismatch is lowered or raised there, with the figure, in the same pull request. The seconds are J2's 180.
  "secretary-playable-event@redesign": {
    ceiling: { presses: 12, screens: 5, visits: 5, returns: 0, boxes: 7, chars: 121, seconds: 180 },
    target: { screens: 5, returns: 0, seconds: 600 },
    by: "the one create answers the day and the round; Publish to players on Tee times & draw (no Home visit, S4); next: the course answered at the create when the club has one",
  },

  // J3 WITH THE REDESIGN SHOWN (R5b; `secretary-copy-last-event@redesign`): Copy last event from the home in build mode. The
  // create does not touch the copy, so the walk is J3's own: 3 presses (Create the copy, Entries, Open entries), 2 screens,
  // 1 box (the day), no characters. DESK-COUNTED from the spec, not yet read off CI's JOURNEY line: the first CI run
  // confirms it, and a mismatch is lowered or raised there, with the figure, in the same pull request.
  "secretary-copy-last-event@redesign": {
    ceiling: { presses: 3, screens: 2, visits: 2, returns: 0, boxes: 1, chars: 0 },
    target: { presses: 2, screens: 2, visits: 2, returns: 0, boxes: 1, chars: 0 },
    by: "cut B (open entries where the copy lands: no Entries press)",
  },

  // THE STANDARD SET-UP, UNDER 10 PRESSES (U0; QA test plan "under 10", 8 Dec 2026; Ajay, 8 Dec: "QA needs to prove it
  // that a tournament can be setup under 10 clicks", "I am not including customeize ones. just the standard"). Walked by
  // `e2e/standard-setup-under-ten.spec.ts`: a signed-in secretary at a club that already exists (its course and its one
  // competition tee on file, eight members on its roster, one finished event), from her Home to the tee sheet published
  // to players, on the STANDARD set-up: a club medal, one round, net stroke play, the Rules allowance, the club's roster,
  // a Random draw. Every press is counted, the "New event" press and every dialog's Confirm included; a second counter
  // in the browser must agree. The quality half runs in the same test, and a low count on a wrong event fails.
  //
  // HELD PER PROJECT, AT WHAT CI MEASURES (the QA gate of #1577, 8 Dec, C1 and C2): a ceiling is the journey as it IS,
  // never a wish, so the "under 10" goal is held by the CLAIM GATE below (`standardSetupClaim`), not by the ceiling. The
  // ceilings were `null` until CI printed a JOURNEY line per project. MEASURED on #1685 at 29db3ed69, CI run 48314129264,
  // all three projects: the redesign walk 12 presses on desktop, 15 on phone and small-phone (the menu), 5 screens over 5
  // visits, 0 returns; the walk on today's screens 20 presses on desktop, 25 on phone and small-phone, 6 screens over 7
  // visits (it passes through /stages), 1 return, 3 boxes, 20 characters. The ratchet holds both ways from here.
  // LOWERED WITH S4 (Publish to players in one press, 12 Dec 2026), desk-counted from those measured figures: the redesign less
  // "Save & publish" and "Publish the tee sheet", 12 → 10 and 15 → 13; today's screens less those two and the trip to the
  // Dashboard (its press, and on a phone "Open menu" with it), 20 → 17 and 25 → 21, 6 screens over 6 visits, 0 returns.
  // CI's JOURNEY line confirms them, per project, in the same pull request.
  // `ceiling` is the DESK count, for reference only (`ceilingByProject` governs).
  //
  // The redesign is the headline (it ships at launch). Desk count, at a desk: "Tournaments" in the menu, "Create
  // tournament" (the kind, the day, the course and the name already answered), on Entries "Select all" and "Add 8
  // members", "Event" in the menu, the club's tee, Save, "Tee times & draw" in the menu, "Publish to players" and
  // "Publish to players" in the dialog: 10; on a phone 13 ("Open menu" before each of
  // the three menu trips).
  // LOWERED AGAIN WHEN THE CREATE STORED ITS TEES (RD-05's writer, 14 Dec 2026), desk-counted: the club's one competition set is
  // the event's from the create, so the trip to Event goes ("Event" in the menu, the tee, Save; on a phone "Open menu" too):
  // 10 → 7 and 13 → 9, 4 screens over 4 visits. CI's JOURNEY line confirms it, per project, in the same pull request.
  // LOWERED ON A PHONE BY THE NEW FRAME'S TABS (RD-16, 14 Dec 2026), desk-counted: while an event is set up Tee times is a tab, so that trip
  // is one press where it was "Open menu" and the link: 9 → 8. The desk's count does not move. CI's JOURNEY line confirms it.
  // LOWERED BY THE WHOLE ROSTER IN ONE PRESS AND HOME'S CREATE (20 Dec 2026), desk-counted: nothing is on at this club, so Home draws
  // the one create and the trip to Tournaments goes (on a phone "More" with it), and the whole roster goes in with one press where it was "Select all" and
  // "Add 8 members". 7 → 5 at a desk, 8 → 5 on a phone, 3 screens over 3 visits: "Create tournament", "Add all 8 members", "Tee times &
  // draw", "Publish to players" and its dialog. CI's JOURNEY line confirms it, per project, in the same pull request. A club with an
  // event already on finds the create one press away, on Events: 6 at a desk.
  // Route: /dashboard → /registration → /foursomes. No seconds ceiling until the panel sets one.
  "secretary-standard-setup@redesign": {
    ceiling: { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    ceilingByProject: {
      desktop: { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
      phone: { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
      "small-phone": { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    },
    target: { presses: 5, screens: 3, visits: 3, returns: 0, boxes: 0, chars: 0 },
    by: "nothing: the tees at the create (U2), one publish (S4), the create on Home and the roster in one press are in",
  },
  // THE SAME WALK ON THE SCREENS AS THEY ARE (no preview), printed beside the headline and held by its own ratchet.
  // Desk count, at a desk: "Create tournament" on Home, "Create tournament" (a single round already chosen),
  // "Add all 8 members", "Tournament details" in the sidebar, the first day's box and the last day's (the tap
  // that opens a date picker is a press, plan §1; the pick is a box), "Save event", the club's tee, "Save settings",
  // "Tee times & draw" in the sidebar, "Publish to players" and its dialog, and the round's own presses: 15 (17 as CI measured it before 20 Dec 2026,
  // less "A single round" and "Select all"; on a phone 21 → 18, those two and the "Open menu" before Tournaments); 3 boxes (the name, the first and last day where the create leaves
  // the day unset) and the name's 20 characters (`zz-std10-` + the 5-character project tag + " Medal").
  // Route: /dashboard → /tournaments → /registration → /event → /stages → /foursomes (no return: the press is on Tee times).
  "secretary-standard-setup": {
    ceiling: { presses: 15, screens: 6, visits: 6, returns: 0, boxes: 3, chars: 20 },
    ceilingByProject: {
      desktop: { presses: 15, screens: 6, visits: 6, returns: 0, boxes: 3, chars: 20 },
      phone: { presses: 18, screens: 6, visits: 6, returns: 0, boxes: 3, chars: 20 },
      "small-phone": { presses: 18, screens: 6, visits: 6, returns: 0, boxes: 3, chars: 20 },
    },
    target: { presses: 5, screens: 4, visits: 4, returns: 0, boxes: 0, chars: 0 },
    by: "the redesign (it replaces these screens at launch), and with it every cut the redesign's key names",
  },

  // J8 THE RUN DAY and J9 THE FINISH (the Golf Product Lead's item 2, 9 Dec 2026), on TODAY'S screens, walked by
  // `e2e/secretary-run-day.spec.ts`. UNMEASURED: `ceilingByProject` is null until CI's first run prints a JOURNEY line per
  // project; those figures are then written here, each with its run id and sha, and the ratchet holds both ways. They are
  // NEVER a guess. `ceiling` below is the DESK count, for reference only (`ceilingByProject` governs); the targets are the
  // GPL's. A card's 18 hole figures are counted apart (printed as JOURNEY-HOLES), not as presses or boxes.
  // Desk count, J8: "Open score entry"; per paper card the player's choice, "Full card" and "Save scorecard" (the second
  // card's "Full card" only if the screen shows it again); "Dashboard" in the menu; "Close Round 1"; "Close the round": 9
  // (10 on a phone, "Open menu"). Route: /dashboard → /entry → /dashboard (one return).
  "secretary-run-day": {
    ceiling: { presses: 9, screens: 2, visits: 3, returns: 1, boxes: 0, chars: 0 },
    // MEASURED on #1685 at 198494c18, repeat-spec runs 48301829666 (desktop) and 48301834842 (phone), three repeats each, every
    // count identical across the repeats: desktop 12 presses, phone 13 (the menu), both 2 screens over 2 visits, 0 returns, 0 boxes,
    // 0 chars (40-43 s and 43-45 s; no seconds ceiling set). The desk count above (9) was short by 3: the 12 include 2 "Approve
    // anyway" presses, one on each paper card. A later PR (keyed cards count as returned) removes those 2, and THIS CEILING IS
    // LOWERED THEN (the ratchet fails an under-run, so that PR must). Small-phone: 13 presses, 2 screens, 2 visits, 0 returns
    // (CI run 48305342094 at 271581126).
    ceilingByProject: {
      desktop: { presses: 12, screens: 2, visits: 2, returns: 0, boxes: 0, chars: 0 },
      phone: { presses: 13, screens: 2, visits: 2, returns: 0, boxes: 0, chars: 0 },
      "small-phone": { presses: 13, screens: 2, visits: 2, returns: 0, boxes: 0, chars: 0 },
    },
    target: { presses: 7, screens: 2 },
    by: "the card entry and the close meeting in one place (S5, NAV-2, C4): a measured before, then lower ceilings of their own",
  },
  // J9 MEASURED on #1685 at 271581126, CI run 48305342094, all three projects identical: 5 presses, 3 screens over 4 visits,
  // 1 return, 0 boxes, 0 chars (18 s). Route /dashboard → /money → /prizes → /dashboard: Award prizes goes through /money to
  // /prizes and the walk comes back to /dashboard for the fresh-load check. THE 1 RETURN IS MEASURED, NOT ENDORSED: it is for the
  // Golf Product Lead to judge whether it is the app's path or the walk's. The desk count below (2 screens, 0 returns) was wrong.
  // LOWERED on #1728 (CI run 48682880814 at 143cbc3c8, all three projects identical): 5 presses, 2 screens over 3 visits, 1 return.
  // Award prizes now opens /prizes#winners itself (WINNERS_DOOR), so /money left the route: /dashboard → /prizes → /dashboard.
  // Desk count, J9: "Make results final" and its confirm, "Award prizes", the winner and the runner-up chosen: 5.
  "secretary-finish": {
    ceiling: { presses: 5, screens: 2, visits: 2, returns: 0, boxes: 0, chars: 0 },
    ceilingByProject: {
      desktop: { presses: 5, screens: 2, visits: 3, returns: 1, boxes: 0, chars: 0 },
      phone: { presses: 5, screens: 2, visits: 3, returns: 1, boxes: 0, chars: 0 },
      "small-phone": { presses: 5, screens: 2, visits: 3, returns: 1, boxes: 0, chars: 0 },
    },
    target: { presses: 4, screens: 2, returns: 0 },
    by: "the finish asked once (NAV-3: Award prizes arriving where a winner can be chosen)",
  },
};

/**
 * The ceiling a journey is held to in one project and engine: `ceilingByProject` when the journey has one (`null` while
 * that project is unmeasured, or not named), else the journey's single `ceiling`; `undefined` for a journey with no
 * budget. Another engine than Chromium is its own key (`webkit-phone`): WebKit's projects share Chromium's names.
 */
export function ceilingOf(name: string, project: string, engine: string | undefined = process.env.E2E_ENGINE, budgets: Readonly<Record<string, JourneyBudget>> = JOURNEY_BUDGETS): Limits | null | undefined {
  const b = budgets[name];
  if (!b) return undefined;
  if (!b.ceilingByProject) return b.ceiling;
  const key = engine && engine !== "chromium" ? `${engine}-${project}` : project;
  return b.ceilingByProject[key] ?? null;
}

/** What a journey is held to where the new rooms are drawn for everybody: its ceiling, with what the new rooms make shorter. */
export function newRoomsCeiling(name: string, budgets: Readonly<Record<string, JourneyBudget>> = JOURNEY_BUDGETS): Limits | undefined {
  const b = budgets[name];
  return b && { ...b.ceiling, ...b.onTheNewRooms };
}

/**
 * THE CLAIM'S OWN CAP (QA test plan §4.2): "under 10" is 9 presses at most. ONE place: any landing-page or marketing figure
 * reads `standardSetupClaim()`, never a typed number. Raising this constant is AJAY'S RULING ONLY, named beside it; the PM
 * cannot. Ajay, 8 Dec 2026: "I want to get it to under 10".
 */
export const STANDARD_SETUP_CLAIM_PRESSES = 9;

/** The journey the claim is made from: the redesign, which is what a club gets at launch. */
export const STANDARD_SETUP_CLAIM_KEY = "secretary-standard-setup@redesign";

/**
 * Whether the per-project ceilings were read off CI. False until the PR that writes the first CI JOURNEY lines into
 * `ceilingByProject` sets it, naming the run.
 */
export const STANDARD_SETUP_MEASURED = false;

/**
 * THE CLAIM GATE (QA gate of #1577, C2): the figure the claim may quote, or why not. The figure is the MOST presses any
 * project's ceiling holds (a phone's count is the claim, never the desk's alone). Not yet while the ceilings are
 * unmeasured or any is missing, while a known finding is open against the event (`STANDARD_SETUP_KNOWN`: a low count on
 * a wrong event is no claim), or while the most is over the cap. (Before it is signed PROVEN, QA also asks for a run
 * with the redesign switched on as it ships, not its build preview: that is the PR that sets `measured`.)
 */
export function standardSetupClaimWhy(
  budgets: Readonly<Record<string, JourneyBudget>> = JOURNEY_BUDGETS,
  measured: boolean = STANDARD_SETUP_MEASURED,
  known: readonly KnownFinding[] = STANDARD_SETUP_KNOWN,
  cap: number = STANDARD_SETUP_CLAIM_PRESSES,
): { presses: number | null; why: string } {
  const byProject = budgets[STANDARD_SETUP_CLAIM_KEY]?.ceilingByProject;
  const held = Object.entries(byProject ?? {});
  const unmeasured = held.filter(([, l]) => !l || l.presses === undefined).map(([p]) => p);
  if (!measured || !held.length || unmeasured.length) return { presses: null, why: `not measured on CI yet (${unmeasured.join(", ") || "no project"})` };
  const most = Math.max(...held.map(([, l]) => l!.presses!));
  if (known.length) return { presses: null, why: `a known finding is open against the event (${known.map((k) => `${k.check} ${k.plan}`).join(", ")})` };
  if (most > cap) return { presses: null, why: `${most} > ${cap}` };
  return { presses: most, why: `${most} presses at most, on every project measured` };
}

export function standardSetupClaim(
  budgets: Readonly<Record<string, JourneyBudget>> = JOURNEY_BUDGETS,
  measured: boolean = STANDARD_SETUP_MEASURED,
  known: readonly KnownFinding[] = STANDARD_SETUP_KNOWN,
  cap: number = STANDARD_SETUP_CLAIM_PRESSES,
): number | null {
  return standardSetupClaimWhy(budgets, measured, known, cap).presses;
}
