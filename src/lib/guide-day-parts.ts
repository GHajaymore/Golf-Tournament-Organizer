/**
 * THREE PARTS OF THE ORGANIZER'S GUIDE THAT ARE WRITTEN FOR A MOMENT, NOT A SCREEN (help audit, 8 Dec 2026,
 * fixes 3, 8 and the wrong-score recipe): "when something goes wrong on the day", "a wrong score after the
 * round", and a glossary. They sit in their own file so the guide's long middle stays where other pull requests
 * are editing it; `guide-steps.ts` adds them at its end.
 *
 * ROOM NAMES ARE READ, NOT TYPED: `screenName(href)` for a room, `PHASE_WORDS` for where a tournament is. A rename
 * of a room therefore reaches these parts by itself. A button is in [[double brackets]] and is one the guide
 * already names elsewhere. Golf words that differ by country are tokens (`{organizer}`, `{groupOfTwo}`).
 *
 * Written against the app on main: nothing here describes a menu the redesign has not shipped.
 */

import type { GuideSection } from "./guide-steps";
import { screenName } from "./nav";
import { PHASE_WORDS } from "./domain/event-next";

const ENTRY = screenName("/entry");
const SHEET = screenName("/foursomes");
const ENTRIES = screenName("/registration");
const ROUNDS = screenName("/stages");
const REPORTS = screenName("/reports");
const DASHBOARD = screenName("/dashboard");
const MESSAGES = screenName("/messages");
const ANNOUNCEMENTS = screenName("/announcements");
const PRIZES = screenName("/prizes");
const SIDE_GAMES = screenName("/group-games");
const PRINT = screenName("/print");
const BOARD = screenName("/leaderboard");

/** The part for the day itself: one problem, one answer, the room and the button. */
export const TROUBLE_PART: GuideSection = {
  id: "trouble",
  part: "Part 13",
  title: "When something goes wrong on the day",
  blocks: [
    {
      kind: "p",
      text: "One answer for each thing that goes wrong on the course. Each says what to do, in which room, and which button. Nothing here loses a score: the players' phones keep what they entered until it has been sent.",
    },
    { kind: "h", text: "A player has no signal" },
    {
      kind: "list",
      items: [
        "**Nothing to do.** The phone keeps every hole and sends it by itself when there is signal again. Each hole shows where its score is: **On your phone**, **Sent** or **Not sent**.",
        "**A player reaches the scorer's table with holes still on their phone.** Ask to see the card. The holes marked **On your phone** are not with you yet. Wait a minute for the signal, or enter the card on " + ENTRY + " from what the phone shows.",
        "**No signal at the table either.** Take the cards, paper or phone, to where there is signal and enter them there.",
      ],
    },
    { kind: "h", text: "A phone is dead or the wrong person is keeping the card" },
    {
      kind: "list",
      items: [
        "**Flat battery.** Any player in the group presses **Take over the card** on their phone and confirms once. The card moves to their phone and the change is logged under both names.",
        "**The wrong person is keeping it.** Same press. The scorer can also hand the card on, by name, to somebody else in the group.",
        "**The old phone enters a hole afterwards.** It is refused with “its last scores weren't saved” and then follows the card.",
        "**No phone in the group will work.** Enter the card yourself on " + ENTRY + ": choose the round and the player, then [[Save scorecard]].",
      ],
    },
    { kind: "h", text: "A paper card, or a card that never reached you" },
    {
      kind: "list",
      items: [
        "**One card.** On " + ENTRY + ", choose the round and the **Player**, enter it **Hole by hole** or as a **Full card**, and press [[Save scorecard]].",
        "**Many cards.** Enter them one at a time. On a round where each player has a card, one you type waits under **Needs attention** until you press [[Approve anyway]] on it.",
        "**Two people changed the same hole.** Nothing is written. The card shows **Mine** and **Theirs** for the holes that differ. Choose [[Use theirs]] or [[Keep mine]].",
        "**A card is disputed.** It stays off the leaderboard until you settle it on " + ENTRY + ". A match in a round robin counts as not played yet, never as a halve.",
      ],
    },
    { kind: "h", text: "A player has not turned up, or turns up late" },
    {
      kind: "list",
      items: [
        "**A player has not arrived.** On " + ENTRIES + ", press × on their row, then [[Withdraw]]. They come off the tee sheet and the board. The results list a player who never teed off as **DNS**, and one who had started as **WD**.",
        "**Their group is now short.** " + SHEET + " says what that leaves, for example “Group 3 goes out as a {groupOfTwo}”. Leave it, or put somebody in.",
        "**Somebody is on the Waitlist.** While late entries are open the first one moves into the place by themselves and the screen names them. They need a group: [[Put in group]] on " + SHEET + ".",
        "**Withdrawn by mistake.** Press [[Put back]] beside their name under **Withdrawn**.",
        "**A walk-in wants to play.** On " + ENTRIES + ", use [[Add late entry]]. A late entry is taken until the last published tee time of Round 1. After that an {organizer} must [[Make a committee correction]] to the field.",
      ],
    },
    { kind: "h", text: "Weather: suspend play, or lose the round" },
    {
      kind: "list",
      items: [
        "**Lightning or heavy rain.** Press [[Suspend play]] at the top of any screen, add a reason, then [[Suspend play now]]. Every player's screen turns red within about 20 seconds, and the public board says so.",
        "**A player who may not be told.** A phone in a pocket with alerts off, and an iPhone using the browser instead of the Home Screen app, hears nothing until the player looks. Sound the horn as well.",
        "**Back out.** Press [[Resume play]], then [[Resume play now]]. It asks first because a resume sends the field back out.",
        "**The round is rained off.** When nobody has played a hole, you can close the round: the result then stands on the rounds played. To play it on another day, press [[Keep it open]] and change the round's day under **Played on** on " + ROUNDS + ".",
        "**The event cannot be finished.** On " + DASHBOARD + ", open **More actions** on the status card and press **End this event early…**. Results are decided on the rounds played.",
      ],
    },
    { kind: "h", text: "Tell the players something" },
    {
      kind: "list",
      items: [
        "**Everybody on the course.** Post it on " + ANNOUNCEMENTS + " and tick **Pin to the top of players' Today screen**. It shows on Today. It is not pushed to phones.",
        "**One group or one person.** Use " + MESSAGES + ". The line under **Who is this for?** says who it goes to, and a message cannot be called back.",
        "**Everyone, urgently.** [[Suspend play]] (above) also reaches the locked phone of any player who turned alerts on.",
      ],
    },
    { kind: "h", text: "A result is questioned" },
    {
      kind: "list",
      items: [
        "**A player flags their card** with **Something on this card is wrong**. It stays off the board until you settle it on " + ENTRY + ".",
        "**A match result is disputed.** Settle it on " + ENTRY + ", or [[Reopen]] the result, correct the holes and confirm it again.",
        "**It is already final.** See Part 14, “A wrong score after the round”.",
      ],
    },
    {
      kind: "tip",
      text: "Before the round: choose **Who keeps score** on " + ROUNDS + ", publish the tee sheet and print the cards from the " + PRINT + ". Every answer above is easier with one scorer per group and a paper card in the bag.",
    },
  ],
};

/** The recipe for a score that is wrong once the round is over. */
export const WRONG_SCORE_PART: GuideSection = {
  id: "wrongscore",
  part: "Part 14",
  title: "A wrong score after the round",
  blocks: [
    {
      kind: "p",
      text: "A player says a hole is wrong and the results are out. What you do depends on how far the tournament has got. Find the line below that fits, and do only that one. Always: the player's own card is the evidence, so look at it first.",
    },
    { kind: "h", text: "Which case is it?" },
    {
      kind: "table",
      head: ["The tournament is…", "Do this", "Who may"],
      rows: [
        ["Round still open", "Correct the card on " + ENTRY + " and save it. A certified card asks first.", "{Organizer} or assistant"],
        ["Card approved, round open", "Reopen the card, correct it, approve it again.", "{Organizer} or assistant"],
        ["Round closed, tournament not final", "Take the tick off “Is this round over?” on " + ROUNDS + ", then correct the card.", "{Organizer} or assistant"],
        ["Results final", "Reopen tournament on " + DASHBOARD + ", correct the card, then make the results final again.", "{Organizer}"],
      ],
    },
    { kind: "h", text: "The steps, for a card the committee has already approved" },
    {
      kind: "steps",
      items: [
        "Open " + ENTRY + ", choose the round and the player, and look at the hole the player means. Compare it with their own card, their phone or the paper card.",
        "Press [[Reopen]] on the approved card.",
        "It asks first, because prizes already given on these scores are taken back. Press [[Reopen the card]]. The card stays where it is on the list and says **Reopened, to approve again**.",
        "Change the hole and press [[Save scorecard]].",
        "Approve it again with [[Approve N clean cards]], or [[Approve anyway]] from **Needs attention**. It is there once you have left Score entry and come back. Only an approved card is a result.",
        "Look at the " + BOARD + ". The player's total and place have moved, and so has everyone who was level with them.",
      ],
    },
    { kind: "h", text: "If the results are already final" },
    {
      kind: "steps",
      items: [
        "On " + DASHBOARD + ", press [[Reopen tournament]] and confirm. Score entry is read-only while the tournament is complete, so nothing can be corrected before this.",
        "Correct and approve the card as above.",
        "Press [[Make results final]] again and confirm. The boards switch back to Final standings.",
        "Confirm the champion and the prize winners again. Reopening took them back, and each says who it was.",
        "Tell the players. Post a notice on " + ANNOUNCEMENTS + " saying what changed, because the final report and any link already shared will show the new figures when it is opened.",
      ],
    },
    { kind: "h", text: "What else moves" },
    {
      kind: "list",
      items: [
        "**The cut.** If a cut was made from this round, check who is in and out once the card is corrected. A late entrant is never given a place once the cut is made.",
        "**Ties and countback.** The board re-runs them from the corrected cards, so a tie can appear or go.",
        "**Money you offered.** Once the tournament is complete, the prize list and the side games' stakes are shut. [[Reopen tournament]] is the way back in. What is recorded (who has paid, awarding a prize, settling up) never locks.",
        "**Prizes already awarded.** Check " + PRIZES + " and " + SIDE_GAMES + " after the correction. A prize is awarded by you, so reopening the tournament, or a round, a match or a card after the prizes were given, or disqualifying or reinstating a player, takes back the champion and every prize a score decides. Each line says who it was and why: award it again from the corrected result. Nearest the pin, longest drive, contest winners and recorded payments stay as they were.",
        "**A round that nobody should have scored.** [[Clear scores]] on " + ENTRY + " removes the cards or results of chosen players, or of the whole round. It cannot be undone. Entries, flights and tee times stay.",
      ],
    },
    {
      kind: "warn",
      text: "**Do not use Clear scores to fix one hole.** It removes the whole card. Correct the hole instead. Save Clear scores for a round that was scored by mistake.",
    },
    {
      kind: "tip",
      text: "What the player is told: “Signed already? Tap Change my card.” They can, until you approve the card, or for 15 minutes where nobody approves cards. After that, and once the results are final, they cannot change it themselves and are told to ask you. Players' Help says so under “Something on my card is wrong.” Export the corrected results again from " + REPORTS + ".",
    },
  ],
};

/** What each phase of a tournament means, said in the words the dashboard draws. */
const PHASE_MEANING: Record<keyof typeof PHASE_WORDS, string> = {
  "setting-up": "Set-up is not finished. What's next says the job in front of you.",
  ready: "Every set-up job is done. The next press publishes it to players.",
  upcoming: "Published to players. Nobody has teed off yet.",
  live: "A round is being played today.",
  "between-rounds": "A round is over and the next has not begun.",
  "play-over": "Every round has been played. The results are not yet final.",
  "results-final": "Results are final. Prizes may still be awarded.",
  complete: "Nothing is left to do.",
};

/** The glossary: golf words first, then the dashboard's own words. */
export const GLOSSARY_PART: GuideSection = {
  id: "glossary",
  part: "Part 15",
  title: "Glossary: words you will meet",
  blocks: [
    {
      kind: "p",
      text: "The golf words and the words the dashboard uses, in plain language. Press the search box and type any word you do not know.",
    },
    { kind: "h", text: "Golf words" },
    {
      kind: "table",
      head: ["Word", "What it means here"],
      rows: [
        ["Gross", "The strokes a player took, with no handicap taken off."],
        ["Net", "Gross less the player's strokes for the round. The fairest way to compare players of different ability."],
        ["Stableford", "Scored in points on each hole, not strokes. More points is better. A bad hole costs only that hole's points."],
        ["Handicap index", "A number that says how good a player is. It travels with the player from course to course."],
        ["Course handicap", "The handicap index turned into strokes for one course and one set of tees."],
        ["Playing handicap", "The course handicap after the round's allowance, as whole strokes. This is the number of strokes the player is given."],
        ["Allowance", "The part of the handicap used in a format, for example 95% for stroke play. It is set when you add the round."],
        ["Flight", "A division of the field by handicap, with its own prizes and, in a knockout, its own bracket. Also called a division."],
        ["Cut", "A line that sends only the top of the field into the next round. Set on the round before it. A cut is also how a field qualifies for a knockout."],
        ["Countback", "How a tie is split by looking at the last nine, six, three holes and then the last hole. Over several rounds the better last round comes first."],
        ["Play-off", "Extra holes played to decide a tie for first. You say who won it in the box that makes the results final, and every board then names them."],
        ["Skins", "Each hole is a prize. Ties carry the prize to the next hole. There is no finishing position."],
        ["Bye", "A free pass into the next round of a knockout. Only the first round has byes."],
        ["Tee sheet", "The groups and the times they go out. Also called the draw or tee times."],
        ["Round code", "A short code on a sign that a group types to score on one phone."],
        ["Waitlist", "A player waiting for a place. The first on it moves in when somebody withdraws."],
        ["WD, DNS, DQ", "Withdrew after starting, did not start, disqualified. Each is listed without a place."],
        ["Committee correction", "How an {organizer} changes one part of a published tournament, with a reason on record."],
      ],
    },
    { kind: "h", text: "Where a tournament is" },
    {
      kind: "table",
      head: ["Word on the dashboard", "What it means"],
      rows: (Object.keys(PHASE_WORDS) as (keyof typeof PHASE_WORDS)[]).map((k) => [PHASE_WORDS[k], PHASE_MEANING[k]]),
    },
    {
      kind: "tip",
      text: "The dashboard's **What's next** shows where each of the club's tournaments is, in these words, and the one thing it is waiting for.",
    },
  ],
};

export const DAY_PARTS: GuideSection[] = [TROUBLE_PART, WRONG_SCORE_PART, GLOSSARY_PART];
