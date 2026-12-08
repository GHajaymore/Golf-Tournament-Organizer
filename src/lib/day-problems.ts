/**
 * WHEN SOMETHING GOES WRONG ON THE DAY (help-audit fix 3, Ajay, 8 Dec 2026: "top notch documentations, help").
 *
 * The organizer's one page for the worst moment: each problem, then one to three plain steps. The guide
 * already holds these facts in seven places; this is the one page that gathers them.
 *
 * EVERY NAME A STEP USES IS DECLARED in `names` with the file that draws it, and `day-problems.test.ts`
 * reads that file (through `readSource`, comments stripped) to prove the button or room still says exactly that,
 * and that the step's own words contain it. So a button renamed breaks a test instead of a morning.
 *
 * Where the answer depends on a state (before the card is approved, or before the results are final) a step
 * says both. Where nothing can be done today, the entry says so plainly. No money is mentioned: it is
 * final only, never live (`docs/claude/money.md`).
 */

export type DayProblemId =
  | "wrong-score"
  | "card-lost"
  | "phone-dead"
  | "no-signal"
  | "player-missing"
  | "rained-off"
  | "play-suspended"
  | "disputed-result";

/** A button, link or room named in a step, and the source file that draws it. */
export interface NamedThing {
  label: string;
  file: string;
}

export interface DayProblem {
  id: DayProblemId;
  title: string;
  /** One to three plain steps; each says the labels it names exactly as the screen does. */
  steps: string[];
  names: NamedThing[];
}

const NAV = "src/lib/nav.ts";
const KEEPING = "src/components/PlayGroupKeeping.tsx";
const CONFLICT = "src/components/CardConflict.tsx";
const SCORE = "src/components/ScoreEntryClient.tsx";
const STATUS = "src/components/PlayStatusControl.tsx";
const LIFECYCLE = "src/components/LifecycleBar.tsx";
const TRACK = "src/lib/domain/lifecycle-track.ts";

export const DAY_PROBLEMS: DayProblem[] = [
  {
    id: "wrong-score",
    title: "A wrong score, found after the round",
    steps: [
      "Before the card is approved: open Score entry, find the player, correct the hole and save.",
      "After the card is approved: an organizer presses Reopen on that card (an assistant does not see it), corrects the hole, then presses Confirm result again.",
      "After results are final: press Reopen tournament on the Dashboard (it asks first), correct the card, then press Make results final again. Make a committee correction does not do this: it opens one part of setup while the tournament is live, not scores after the end.",
    ],
    names: [
      { label: "Score entry", file: NAV },
      { label: "Reopen", file: SCORE },
      { label: "Confirm result", file: SCORE },
      { label: "Reopen tournament", file: LIFECYCLE },
      { label: "Make results final", file: LIFECYCLE },
      { label: "Make a committee correction", file: "src/components/CommitteeCorrection.tsx" },
    ],
  },
  {
    id: "card-lost",
    title: "A card is lost",
    steps: [
      "A card kept in the app cannot be lost: every hole that was sent is held by the committee. Open Score entry to see what the committee holds.",
      "Any hole that was not sent is held only on the player's phone. When it is back on, it offers Send these holes.",
      "A paper card that is lost is not something the app can bring back. Agree the holes with the player and enter them on Score entry.",
    ],
    names: [
      { label: "Score entry", file: NAV },
      { label: "Send these holes", file: CONFLICT },
    ],
  },
  {
    id: "phone-dead",
    title: "The scorer's phone is dead",
    steps: [
      "Any player in the group presses Take over the card on their own phone and confirms. The card moves to their phone and the change is logged under both names.",
      "The scorer can instead press Hand the card to someone else, by name, while the phone still works.",
      "Holes the dead phone never sent stay on it. Once it is charged and back on, it offers Send these holes; no other phone can send them.",
    ],
    names: [
      { label: "Take over the card", file: KEEPING },
      { label: "Hand the card to someone else", file: KEEPING },
      { label: "Send these holes", file: CONFLICT },
    ],
  },
  {
    id: "no-signal",
    title: "There is no signal on the course",
    steps: [
      "Nothing to press. Scores are held on the phone, marked On your phone, and send by themselves when the signal comes back; Sent means the committee has them.",
      "If somebody edited the same card meanwhile, the phone asks which is right: press Keep mine or Use theirs.",
      "A leaderboard opened with no signal says it is showing the scores it last had, so it can be behind.",
    ],
    names: [
      { label: "On your phone", file: "src/lib/domain/pending-card.ts" },
      { label: "Keep mine", file: CONFLICT },
      { label: "Use theirs", file: CONFLICT },
    ],
  },
  {
    id: "player-missing",
    title: "A player is missing (no-show or withdrawal)",
    steps: [
      "Before their group has started: on the Tee sheet press Replace… beside the player and choose who steps in, with the reason No-show, Cancelled or Other. The new player takes the same group and tee time.",
      "After their group has started, or when nobody replaces them: on Entries press Withdraw. The results list them as WD if they had begun and DNS if they had not.",
      "In match play, a round robin or a knockout, a withdrawal leaves their matches to be recorded as walkovers by you; the app does not award them. If you withdrew the wrong player, press Put back on Entries.",
    ],
    names: [
      { label: "Replace…", file: "src/components/ReplacePlayer.tsx" },
      { label: "No-show", file: "src/lib/domain/tee-sheet-replace.ts" },
      { label: "Tee sheet", file: NAV },
      { label: "Entries", file: NAV },
      { label: "Withdraw", file: "src/components/RegistrationClient.tsx" },
      { label: "Put back", file: "src/components/WithdrawnList.tsx" },
    ],
  },
  {
    id: "rained-off",
    title: "A round is rained off",
    steps: [
      "Not yet played: on Rounds & formats change that round's Played on date. Only that round moves, and players with alerts on are told.",
      "Play has started: use Suspend play (see the next entry) and Resume play when it clears.",
      "To end the whole event early, open More actions on the Dashboard's status card and press End this event early…. It asks first, and rounds nobody played close as not played.",
    ],
    names: [
      { label: "Rounds & formats", file: NAV },
      { label: "Dashboard", file: NAV },
      { label: "Played on", file: "src/components/rounds/RoundDayControl.tsx" },
      { label: "Suspend play", file: STATUS },
      { label: "Resume play", file: STATUS },
      { label: "More actions", file: LIFECYCLE },
      { label: "End this event early…", file: TRACK },
    ],
  },
  {
    id: "play-suspended",
    title: "Play has to be suspended",
    steps: [
      "While the tournament is being played, press Suspend play at the top of any console screen, add a reason if you wish, then Suspend play now. Players' screens show a red banner within about 20 seconds.",
      "A phone that is in a pocket or has alerts off is told nothing until its player looks, so sound the horn as well.",
      "When it is safe, press Resume play, then Resume play now. A casual round has no Suspend play.",
    ],
    names: [
      { label: "Suspend play", file: STATUS },
      { label: "Suspend play now", file: STATUS },
      { label: "Resume play", file: STATUS },
      { label: "Resume play now", file: STATUS },
    ],
  },
  {
    id: "disputed-result",
    title: "A result or card is disputed",
    steps: [
      "A disputed card or match stays off the leaderboard until you settle it. Open Score entry; the card says Disputed.",
      "Before results are final: check the holes, correct them if needed, then press Confirm result. A disputed card stops the round from closing until you do.",
      "After results are final: press Reopen tournament on the Dashboard, settle it, then Make results final again.",
    ],
    names: [
      { label: "Score entry", file: NAV },
      { label: "Disputed", file: SCORE },
      { label: "Confirm result", file: SCORE },
      { label: "Reopen tournament", file: LIFECYCLE },
      { label: "Make results final", file: LIFECYCLE },
    ],
  },
];
