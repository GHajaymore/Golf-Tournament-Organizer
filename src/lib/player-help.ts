/**
 * HELP FOR THE PLAYER, AS DATA (Ajay, 2026-10-10).
 *
 * The organizer has a written guide; a player had nothing — "a player's help
 * is the player app itself" (nav.ts), which is true until somebody is standing
 * on a tee not knowing how to sign their card. Ajay chose a plain Help page
 * over an AI help bot: no model, no running cost, and nothing that can answer
 * wrongly with confidence.
 *
 * DATA rather than a page of prose, for the same reason `player-nav.ts` is:
 * a test has to be able to read it. `player-help.test.ts` holds three rules —
 *
 *   - every player screen is the subject of at least one topic, so a screen
 *     added later cannot ship without a word of help (Ajay: "keep a step when
 *     there is any change in the app to update the help section");
 *   - every button a topic names in [[double brackets]] is a label that screen
 *     really draws, so the help cannot describe a control that has been
 *     renamed — the rule `guide-steps.test.ts` holds for the organizer's guide;
 *   - every line is short. A player reads this on a phone, often outdoors, and
 *     `e2e/player-words.spec.ts` allows no sentence of twelve words anywhere
 *     in the player app.
 *
 * WHEN THE APP CHANGES, CHANGE THIS — in the same pull request. The tests
 * catch a new screen and a renamed button; they cannot catch a flow that now
 * works differently, and that part is the author's to keep true.
 */

import { tableInClubWords, type GolfWords } from "./domain/golf-terms";

export interface PlayerHelpTopic {
  /** Stable, for the page's own anchors. */
  id: string;
  /** The question, in the player's words. */
  question: string;
  /** Short lines, in order. A [[label]] is a control the screen really draws. */
  steps: string[];
  /** The screen this is about — where the "Open …" button goes. */
  href: string;
}

export const PLAYER_HELP_TOPICS: readonly PlayerHelpTopic[] = [
  {
    id: "enter",
    question: "How do I enter a tournament?",
    href: "/me/events",
    steps: [
      "Open Events and find the tournament.",
      "Next season's shows too, once you can enter.",
      "Tap [[Enter this tournament]].",
      "Full field? Tap [[Join the waiting list]] instead.",
      "You move up if somebody withdraws.",
      "Once Round 1 has teed off, you stay on the list.",
      "A drawn knockout keeps its list too.",
      "Entries closed? Ask your {organizer}. They may add you on the day.",
      "Not a member? Tap Enter as a guest on the sign-up page.",
      "It only shows if your {organizer} switched it on.",
      "After the first card, only your {organizer} can add you.",
    ],
  },
  {
    id: "tee-time",
    question: "Where is my tee time?",
    href: "/me",
    steps: [
      "Open Today.",
      "Your tee time and group are at the top.",
      "Nothing there yet? The draw isn't published.",
      "Moved? You get \"Your tee time has changed\". Today shows the new one.",
      "Told your tee time is being changed? Wait for the new one.",
      "Taking a place at the last minute? You get \"Your tee time is set\".",
      "Cannot play? Tell the club. They may give your place away.",
    ],
  },
  {
    id: "suspended",
    question: "How will I know if play is suspended?",
    href: "/me",
    steps: [
      "A red banner at the top says \"Play is suspended\".",
      "Stop at once. Don't play another shot until your {organizer} resumes play.",
      "App on screen? It turns red within 20 seconds.",
      "On Android, a siren sounds and the phone buzzes too.",
      "Tap the screen once first, so it can sound.",
      "Scoring with a round code? The red banner shows there too.",
      "Phone in your pocket with alerts off? You are not told.",
      "To turn alerts on, open Today and find Get tee-time alerts.",
      "Tap Turn on. They cover play suspended too.",
      "Tap the alert. It opens the event it is about.",
      "Not in that event any more? It says so.",
      "On an iPhone, alerts need TourneyHQ on your Home Screen.",
      "Tap Share, then Add to Home Screen. Turn alerts on there.",
      "Handing your phone to somebody? Sign out first. Your alerts leave with you.",
      "Password reset? Alerts stop on every phone. Turn yours on again.",
      "Play resumed? The banner goes. Go back to where you stopped.",
    ],
  },
  {
    id: "card",
    question: "How do I keep my card?",
    href: "/me/card",
    steps: [
      "Open My card.",
      "Tap a hole, then your strokes.",
      "Higher than the keys go? Tap Other and type it.",
      "In Stableford, did not finish the hole? Tap Picked up.",
      "Finished it? Press your score, however high. It counts as a score.",
      "Picked up? Your card shows points and no gross total.",
      "Modified Stableford: a pick-up scores −3, like a double bogey.",
      "A hole left blank scores the same once the round closes.",
      "Four-ball, and you picked up? Tap Picked up. Your partner's score counts.",
      "Wrong score? Press Previous, then the right one.",
      "Keeping the group's card? Each score goes to the lit name.",
      "The next name lights by itself. Tap a name to fix one.",
      "A tap just after the card moves on is ignored. Tap again.",
      "Typed a 1, 2 or 3? The card waits for a second digit, such as 10.",
      "Group scores kept on this phone and not sent? Open Group to send them.",
      "Says this phone had another score? Press the right one on that hole.",
      "Says a hole was cleared on this phone? Clear it again if needed.",
      "With a round code? Scan your sign, or type the code.",
      "Tap your group, confirm it once, then pick your card.",
      "It saves as you go, even with no signal.",
      "Buttons grey? The page is still loading. Wait a moment.",
      "[[Full card]] shows every hole at once.",
      "Tap a box there and type the score. It replaces what was there.",
      "Using the microphone? Say only the scores, one after another.",
      "On [[Full card]] they go in from the first empty hole.",
      "A word it does not know stops it. It then tells you which hole to put in.",
      "Put a score in by hand and the microphone stops.",
      "No buttons at all? Your club is keeping the cards.",
      "Can't save a score? The event may not be published to players yet. Ask your {organizer}.",
      "No course chosen for the round? Write your scores down and ask your {organizer}.",
      "Its course has no card yet? Do the same.",
      "The app says an earlier round is closed? Ask your {organizer} to open it, then choose your course again.",
      "Then follow the round on the board.",
    ],
  },
  {
    // THE HONEST CARD (2026-10-25): what the marks on each hole mean.
    id: "sent",
    question: "Has the club got my scores?",
    href: "/me/card",
    steps: [
      "Each hole shows where its score is.",
      "A ring means On your phone. It sends by itself.",
      "A tick means Sent. The club has it.",
      "Changed means the club or another phone has a different score. Enter yours again if it is right.",
      "No signal? Keep playing. Your scores stay on the phone. Closing the app keeps them.",
      "Three holes stuck on your phone? The card tells you.",
      "Not sent means the club refused it. The card says why.",
      "Scoring a match? Fix what the card says, then tap [[Try saving again]].",
      "Don't tap the hole again. That clears it.",
      "Not saved means it will not be sent again. The card says why.",
      "A cleared result stays cleared until somebody enters it again.",
      "Was your match drawn again, or taken off the club's list?",
      "Scores still on this phone show above your match. They send by themselves.",
      "Then the card says what the club did with them.",
      "Your card may then be kept on this phone only.",
      "It is shown above your match. It is never sent.",
      "Used a round code? Open that code and your name again.",
      "Show it to the club. They decide what counts.",
      "[[Remove from this phone]] takes it away. It asks you first.",
      "Kept score for a player who left your group?",
      "Scores you had not sent show above your card.",
      "The club is told what they were. The card says so.",
      "Tee sheet hidden? Those scores wait on this phone.",
      "They are sent when the club shows the tee sheet again.",
      "Changed a hole the club changed too? Nothing is overwritten. The card names the hole and what is there now.",
      "Then show your card to the committee.",
      "Did the committee correct a hole? Your card shows the new score and names the hole.",
      "Did they clear a hole? It stays clear. Your old score does not go back by itself.",
      "Both changed one hole? The club's stands until you tap [[Use theirs]] or [[Keep mine]].",
      "Keeping a partner's card? Theirs stands. Press your score again if it is right.",
      "Corrected as you press [[Certify my card]]? Check the hole, then press it again.",
    ],
  },
  {
    id: "match",
    question: "How do I keep my match?",
    href: "/me/match",
    steps: [
      "On Today, tap [[Score this match]].",
      "After each hole, tap the side that won it, or [[Halved]].",
      "Each answer names a side: “Oaks won”, or “Sam & Alex won”.",
      "The card never turns round. Your side may be on the right.",
      "Starting on another hole? Your card opens there and counts from there.",
      "Keeping it with a round code? Scan the sign, or type the code.",
      "A scanned sign opens its own group. Confirm it once.",
      "Typed the code? Tap your group, then confirm it once.",
      "Used this phone before in this tournament? Your last group comes first.",
      "Not your group? Tap [[Not my group]] for the full list.",
      "If your {organizer} chose stroke cards, enter your own strokes instead. The app works out who won each hole.",
      "It saves as you go. Each hole says On your phone or Sent.",
      "Only know the result? Enter the final result, such as 3&2.",
      "It has no hole-by-hole card. Holes are never made up.",
      "Holes already tapped on another phone? It asks before replacing them.",
      "No signal for a final result? Press Save result again later.",
      "Match won? It stays on the screen until you open another.",
      "Nassau? Say who won each nine, if you know.",
      "Not sure? Leave them. The nines wait until you add them. If no other result fits, the app fills one in.",
      "Result signed off? Ask your {organizer} to reopen it to change it.",
      "Result in dispute? Only your {organizer} can change it now.",
      "Match conceded? That stands, and only your {organizer} can change it. Scores you tap after are kept on the card. Your card says who conceded or never turned up.",
      "Changed elsewhere? Only the holes you tapped are sent. Two results for one hole? The card asks you which is right.",
      "Match drawn again with other players? Old scores never count for them.",
      "Old scores still on this phone go to the club first.",
      "The card takes no taps until the club answers.",
      "Match already has a result? Your strokes are not saved over it. Ask your {organizer}.",
      "The board shows your match as you play.",
      "With a round code? Tap [[Leaderboard]] at the top.",
      "No button? Your {organizer} keeps the board to the staff.",
    ],
  },
  {
    // ONE SCORER PER GROUP (2026-11-05, sprint 2 part B): who keeps the card on /play.
    id: "who-keeps",
    question: "Who keeps our group's score?",
    href: "/me/card",
    steps: [
      "Your {organizer} may ask for one scorer per group.",
      "Then one phone enters everyone's scores.",
      "The first phone to confirm the group keeps it.",
      "On every other phone it says whose phone has the card.",
      "Those phones follow the card as the scores go in.",
      "Battery flat? Tap [[Take over the card]] on your phone.",
      "Confirm it once. The other phone stops saving.",
      "Its last scores weren't saved. Its screen says so.",
      "Handing it on? Tap [[Hand the card to someone else]], then a name.",
      "No groups until the tee sheet is out. Until then, keep your own card.",
    ],
  },
  {
    // THE END-OF-ROUND CHECK (2026-11-05): the other side confirms, each player confirms their card.
    id: "end-check",
    question: "How do we check the result at the end?",
    href: "/me/match",
    steps: [
      "Your {organizer} may turn on an end-of-round check.",
      "In a match, the other side checks the result.",
      "Tap [[Confirm the result]], or [[That’s not right]].",
      "The card shows the result you are agreeing to.",
      "Result changed since you opened it? Nothing is confirmed. The card shows the new result.",
      "In stroke play, each player checks their own card.",
      "Tap [[Confirm my card]], or [[Something’s wrong]].",
      "Still playing? There is no result to dispute yet.",
      "A disputed result stays off the leaderboard.",
      "The committee settles it, then it goes up.",
    ],
  },
  {
    id: "strokes",
    question: "How many strokes do I get?",
    href: "/me/card",
    steps: [
      "A dot marks each hole you get a stroke on.",
      "Under Net it says your playing handicap.",
      "That is your course handicap with the round's allowance.",
      "The allowance is taken before rounding, as the Rules say.",
      "So 95% of 7 can be 6.",
      "Tap a hole's dot, or your Net, to see how.",
      "A nine played as 18 holes gives dots on both loops.",
      "With an odd number of strokes, loop one gets the extra.",
      "Your index is the one your club entered.",
      "A live link to your handicap body is coming.",
      "In a four-ball the board lists each player's own playing handicap.",
      "In Best Ball your allowance depends on your side.",
      "It is set by side size and how many scores count.",
      "No figure in the Rules for your side? The sheet says club convention.",
      "Your side's allowance is set when its first card comes in.",
      "It stays for the round, even with a partner gone.",
      "The committee may correct it if the side was drawn wrongly.",
      "In stroke play your side needs a score on every hole.",
      "In a four-ball, one of you holing out is enough.",
      "Miss a hole, and your side has no score that round.",
      "In Stableford a missed hole is only no points.",
      "No handicap index? The {organizer} gives you strokes for net play.",
      "Until then you are scored as a scratch golfer (index 0).",
      "Ask them before your net score is final.",
      "The committee may correct a round's allowance after you play.",
      "Your Net and the board are then worked out again.",
      "Round scored before its course was chosen? Strokes are worked out again.",
      "Your card then says the old figure and the new one.",
      "The scores you entered do not change.",
    ],
  },
  {
    id: "working",
    question: "How was a figure worked out?",
    href: "/me/card",
    steps: [
      "Tap a figure with a dotted line under it.",
      "One sentence opens: the sum, and the Rule it follows.",
      "On your card: a hole's strokes, your Net, your points.",
      "On [[Full card]], tap a hole's box to see its strokes.",
      "On the board: a place, a net score, a DQ.",
      "A tie says what the countback found, or that it's shared.",
      "A play-off for first? It says which player or pair won.",
      "Tap the figure again to close it.",
      "No board published yet? Then there is nothing to explain.",
    ],
  },
  {
    id: "tees",
    question: "Which tees do I play?",
    href: "/me/card",
    steps: [
      "Your {organizer} decides the tees.",
      "For the tournament, for your flight, or for you.",
      "They choose them before the tournament is published.",
      "Your card names the tees you are on.",
      "You cannot change them here. Ask your {organizer}.",
      "A round you have played keeps the tees you played off.",
      "A round that has started keeps its tees.",
      "Your strokes are worked from the par on the course card.",
      "On a card of a higher par than others? You get the difference as strokes.",
      "Sharing one ball? Your side gets the average of its partners' strokes.",
      "Not in Stableford, where par already counts.",
    ],
  },
  {
    id: "uncarded",
    question: "Why does a hole score no points?",
    href: "/me/card",
    steps: [
      "The round's card may have no par for it.",
      "Or no stroke index, so your strokes cannot go there.",
      "That hole then scores no points.",
      "Tap the hole to see which.",
      "No stroke index on the whole card? Then nobody has points or a net place yet. Your own Points show a dash, never 0.",
      "Your net waits until you finish the round.",
      "A side's net, points or to-par may show a dash.",
      "The card lacks what it needs to work it.",
      "To-par needs a par. Net needs a stroke index. Points need both.",
      "Ask your {organizer} to add it from the club's card.",
    ],
  },
  {
    id: "sign",
    question: "How do I sign my card?",
    href: "/me/card",
    steps: [
      "Finish every hole first.",
      "Two rounds? My card stays on this one today, until you sign.",
      "The other round today is one press away, over your card.",
      "Another day? An earlier card not signed is named over this one.",
      "Tap [[Certify my card]].",
      "It then goes to your committee.",
      "A certified card takes no more scores.",
      "Signed too soon? Tap [[Change my card]], then certify it again.",
      "Next round ready? Open its card from a button on this one.",
      "Not signed when the round is closed? It counts as it stands.",
    ],
  },
  {
    id: "wrong",
    question: "Something on my card is wrong.",
    href: "/me/card",
    steps: [
      "Three cases. Find yours.",
      "Not signed yet? Tap the hole and fix it.",
      "It saves as you go. Your {organizer} sees it once sent.",
      "Signed already? Tap [[Change my card]].",
      "Change the score. Then tap [[Certify my card]] again.",
      "Your committee approves cards? You can change it until they do.",
      "Nobody approves cards? You have 15 minutes after you certify.",
      "No button? Your {organizer} can still correct it.",
      "Asked about another score? [[Keep the certified card]] changes nothing.",
      "Card approved? Your {organizer} reopens it first.",
      "They open your card on Score entry and press Reopen.",
      "Then the card can be corrected.",
      "Someone else kept your card? Tap [[Something on this card is wrong]].",
      "The committee settles it before it counts.",
      "Flagged by mistake? Tap [[Certify my card]] to take it back.",
      "Tournament completed? The results are final.",
      "Flagging is refused: Locked because the tournament is completed.",
      "Your {organizer} reopens the tournament.",
      "Reopened? Tap [[Something on this card is wrong]] to flag it.",
      "They fix the card, then make results final again.",
      "Says Read-only at the top? The club's plan has ended.",
      "You can still see your card and the board.",
      "Nothing can change until the club renews.",
    ],
  },
  {
    id: "board",
    question: "Where do I stand?",
    href: "/me/board",
    steps: [
      "Open Board.",
      "Anything the committee has posted is above the scores.",
      "Your own line is always shown.",
      "Standings not published yet? You still see your own scores.",
      "Your place, the draw and the report open when they are.",
      "A cup on stroke cards shows gross and net under names.",
      "A cup can have other points, like a team net total.",
      "A cup cut short is decided on the points played.",
      "A finished tournament links its Final report.",
      "It opens with the prize list and a picture.",
      "Then the highlights, how it was won and what's next.",
      "Signed in, it shows what you won and what you owe.",
      "The settle-up shows once every side game is decided.",
      "Paid your stake in? The {organizer} pays the winners.",
      "Paid, and then a score is corrected? Give nothing back yet.",
      "The settle-up says when a game is not final yet.",
      "It reads Final once the committee closes the round.",
      "A closed round takes no more scores from players.",
      "A late tap shows Not sent. Tell the committee.",
      "Level for the last place at a cut? It says Tied.",
      "You are not out until the committee records the tie.",
      "Your club may send one link: the event page.",
      "It has the entry link, the board and the report.",
      "The TV in the clubhouse shows the same board.",
    ],
  },
  {
    id: "knockout",
    question: "Who do I play in the knockout?",
    href: "/me",
    steps: [
      "Open Today.",
      "Your tie names the round and your opponent.",
      "In a big field it names your flight too.",
      "Only player in your flight? You have no match to play. The club will tell you what happens next.",
      "Only players who made every cut are drawn.",
      "Cut made again before a tie is played? The draw is corrected.",
      "Played it? Tap [[Report the result]]. Round before it still open? Wait until it is closed.",
      "The {organizer} confirms it, and the winner moves on.",
      "One report a match: the last one sent. Agree it first.",
      "Two different winners reported? The {organizer} is told.",
      "Draw changed since your page opened? Your result is not sent on.",
      "It names your match as it is now. The {organizer} is told.",
      "Lost in the first round? Your plate tie shows here.",
      "Board opens on your tie, then the whole draw.",
      "It shows the strokes, the play-by date and what's next.",
      "A big draw opens on your part, marked You.",
      "Other tabs show the rest; Whole draw shows everything.",
      "Find a player shows anybody's path through the draw.",
      "A bye is marked under a name. Nobody plays it.",
      "Tap [[Print the draw]] for a sheet a quarter.",
    ],
  },
  {
    id: "rules",
    question: "What are the rules for this tournament?",
    href: "/me/rules",
    steps: [
      "Open Rules from Board or My card.",
      "It shows the format, handicaps and how ties are settled.",
      "Ties: the better last round, when there are several. Then its last 9, 6, 3, 1.",
      "On net: less ½, ⅓, ⅙, 1/18 of your handicap.",
      "A knockout match that ends level goes to extra holes.",
      "A level cup match is halved: half a point each.",
      "In a round robin, A level match says what happens.",
      "Lower handicap index puts 10.1 ahead of 10.4.",
      "It says the allowance you play off, and whose it is.",
      "In net singles, the higher handicap gets the difference.",
      "Local rules are your club's own words.",
    ],
  },
  {
    id: "withdraw",
    question: "I can't play. How do I withdraw?",
    href: "/me/events",
    steps: [
      "Open Events and find the tournament.",
      "Tap [[Can’t make it? Withdraw]].",
      "After entries close or the draw is out, tell your {organizer}.",
      "They can take you out on the day. They can put you back too.",
      "Started, then withdrew? The board shows WD, with no place.",
      "Out during a round? Your card takes no more scores from then.",
      "A stake in a round you had started stays in.",
      "Out before teeing off? The results show DNS: did not start.",
    ],
  },
  {
    id: "joined-late",
    question: "I joined after a round was finished. What counts?",
    href: "/me/events",
    steps: [
      "Your {organizer} can put you in for the rounds left.",
      "Each round you play counts in that round's own results.",
      "You can win a round on its own.",
      "In stroke play you have no total, cut or place.",
      "The board shows Didn't play Round 1 until you play.",
      "Once you play, it reads Not ranked — didn't play Round 1.",
      "It is never DQ.",
      "In Stableford, your {organizer} sets the Overall result.",
      "One competition: every round counts, so no card means no total.",
      "A season: each round stands alone. You stay in the table.",
      "In Stableford a card you began still counts, for its points.",
    ],
  },
  {
    // ROUNDS SCORED IN DIFFERENT WAYS (ruling 1 of 13 Dec 2026, hunt H5 F1): the total and a round's own result.
    id: "which-rounds-count",
    question: "Why is a round not in my total?",
    href: "/me/board",
    steps: [
      "Points and strokes cannot be added.",
      "The total adds the rounds scored the same way.",
      "Any other round has its own result and its own winner.",
      "The line under the board names the rounds that count.",
      "A medal and matches? The one played last decides.",
      "In a season, the way most rounds are scored decides.",
      "While that round is played, the board opens on it.",
      "Press Overall there to see the total.",
      "A medal beside a team cup never counts in the cup.",
      "The board opens on that medal while it is played.",
      "Press The cup there to see the cup's score. Two like medals are added together.",
      "Your place is your place in the table shown.",
      "No places shown before a final? The line under it says why.",
      "A final can be scored another way, after a cut.",
      "Then the final decides. Missed the cut? You place behind.",
      "Playing in pairs? A new partner makes a new pair.",
      "A new pair has round scores, and no total.",
    ],
  },
  {
    // A PAIR THAT IS NOT THERE (rulings 7 and 10 of 14 Dec 2026): Rule 5.3a for the pair, Rule 23.4 for one partner.
    id: "pair-missing",
    question: "League of clubs: what if a pair is missing?",
    href: "/me/board",
    steps: [
      "The other pair did not turn up? Tell whoever runs the night.",
      "They record it. Your pair wins the match.",
      "Your league may say it is halved, or played later.",
      "Neither pair came? It is not played, and gives no points.",
      "The other club put up fewer pairs? Yours may win unopposed.",
      "Only your partner is missing? You can play alone.",
      "Your partner may join you before any hole starts.",
      "Scores go in once the week is drawn. Until then, keep a paper card.",
    ],
  },
  {
    id: "weeks",
    question: "How do I say which league weeks I'm playing?",
    href: "/me/calendar",
    steps: [
      "Open Your calendar from Events.",
      "Every round you're in is on its day.",
      "Where your league lets you choose, set In or Out there.",
      "Say nothing? The day shows In by default or Out by default.",
      "That is your league's own default, not a choice you made.",
      "When the sign-up window closes, the day is locked.",
    ],
  },
  {
    id: "season",
    question: "How has my season gone?",
    href: "/me/season",
    steps: [
      "Open My season from Events.",
      "It counts your tournaments, rounds and prizes this season.",
      "Each tournament shows your place, as its board shows it.",
      "A team round shows your side's place.",
      "Results not published yet? Your club has not released them.",
      "Best scores compare rounds of the same length.",
      "It is your club's season, or the calendar year.",
      "Nobody else can see this page.",
    ],
  },
  {
    id: "switch",
    question: "I'm in more than one tournament.",
    href: "/me/events",
    steps: [
      "Open Events.",
      "Tap the button on the tournament you want.",
      "Today, Board and My card all follow it.",
      "Playing now means it is being played today.",
      "Play complete means the golf is over.",
    ],
  },
  {
    id: "no-club",
    question: "Events says no tournaments yet. What now?",
    href: "/me/events",
    steps: [
      "Your club's tournaments show once it adds your email.",
      "Use the same email your club has for you.",
      "No club is fine. Tap [[Play a casual round]].",
    ],
  },
  {
    id: "money",
    question: "What do I owe, or what have I won?",
    href: "/me/money",
    steps: [
      "Open Money, when your tournament uses it.",
      "Several rounds? It names the one your side game is for.",
      "It shows your share of costs and any winnings.",
      "It shows your own balance, never another player's.",
      "You see the field's games, your group's and your own.",
      "Starting a side game? You're in it. Your {organizer} adds the rest.",
      "Your group already has that game? Change it on Side games.",
      "Everyone in a game? After its first score, only your {organizer} changes that.",
      "Agree your group's game first. Once one score is saved, only your {organizer} changes it. Card typed at the end? It stays open until then.",
      "Low gross and low net wait until the results are published.",
      "Only people playing in the event can add a cost.",
      "A card in dispute holds its games until it is settled.",
      "Games pay once every card is signed or approved. Closing the round pays too.",
      "In pairs or a team, each with your own ball? In stroke play, games pay when the round is closed.",
      "A casual round pays once every hole is in.",
      "A new tee sheet never moves a group's game to others.",
      "Skins nobody has paid into, and no side game? The group now runs them.",
      "Splitting a cost by percent? Use up to 2 decimal places.",
      "Picked up a hole? You can't win low gross or low net.",
      "Skins: lowest score of those who finish the hole. A pick-up never wins or halves one. A score you press can.",
      "Nine holes made 18? Skins is played over all 18.",
      "Net skins need the course's stroke index. Until it is added, nobody owes anything on them.",
      "Waiting on the Nassau nines? A match came in as a final result. Its money is added once the nines are in. Never given? That nine pays nobody.",
      "You conceded? You lose the match, and any Nassau nine not yet decided.",
      "A match side game goes to whoever wins the play-off. A Nassau's eighteen is halved in a played-off final.",
      "Closest to the pin says Leading until the round is closed.",
      "Winner disqualified? The {organizer} names the winner again. Their stake stays in.",
      "No money moves before then.",
      "Nobody won it? Every stake goes back.",
      "TourneyHQ records money. It never moves it.",
    ],
  },
  {
    id: "messages",
    question: "How do I hear from my club?",
    href: "/me/messages",
    steps: [
      "Tap the chat icon at the top.",
      "Announcements and replies are there.",
      "A badge shows anything unread.",
      "Need your {organizer}? Tap Message the {organizer}.",
      "Every {organizer} running the event reads it and can answer.",
      "In the event? Tap New message to write to another player.",
      "Entry not confirmed yet? You can message your {organizer}.",
      "You can write to other players once it is confirmed.",
      "Playing as a guest? Your link opens messages too. No email needed.",
      "Told your posts are off? You can still message your {organizer}.",
      "Out of the event? You can read messages, not post.",
      "If your mobile number changes, tick “Also text me” again.",
    ],
  },
  {
    id: "casual",
    question: "Can I just play a round with friends?",
    href: "/me/events",
    steps: [
      "Open Events.",
      "Tap [[Play a casual round]].",
      "Pick the game, the players and the course.",
      "Type a handicap as 12.4, or +2.4 for a plus. Leave a box empty and that player plays off scratch (0). Changing it later? An empty box changes nothing: type 0. Once the round has a winner, its handicaps stay as played. Take the winner off first.",
      "Somebody in the group changed a handicap on another screen? What you typed over it is not saved. The line beside the box says the figure held now. Type yours again to replace it.",
      "It needs no tournament and no {organizer}. It is deleted once nobody has scored for a day. Scored after that? It stays on your phone until you press Done.",
    ],
  },
  {
    id: "email-code",
    question: "Why was I asked for a 6-digit code?",
    href: "/me",
    steps: [
      "Setting up your account? We email a 6-digit code first.",
      "Entering from a link? We email a code first.",
      "You are entered when you type it back.",
      "Type it on the same screen. It works for 15 minutes.",
      "Nothing came? Check your spam folder, or press Send a new code.",
      "It proves the address is yours. Nobody else can use it.",
      "Playing with a round code? You need no account and no code.",
      "Password refused as leaked? It was found in a leak elsewhere. Pick another.",
      "Signed in on a new phone? We email you to say so. Not you? Reset your password.",
    ],
  },
  {
    id: "player-link",
    question: "I'm a guest. How do I get in?",
    href: "/me",
    steps: [
      "Your {organizer} gives you a player link. No email or app needed.",
      "Asked to play as a guest from a poster? Your entry waits until your {organizer} says yes. Show the screen at the desk.",
      "Save the code it shows you. It is how you get back in. Keep it to yourself.",
      "Entries closed? See the {organizer} at the desk. They can add you.",
      "Lost your code? Ask your {organizer}. They can show your link.",
      "Open the link, then tap [[Open my card]].",
      "No link to tap? Type the code at tourneyhq.club/p. The round code box takes it too.",
      "Given a slip at the desk? Scan its QR, or type its code.",
      "Your name shows first. Not you? Hand the slip back to the desk.",
      "Capitals and dashes don't matter. An O is read as a zero.",
      "It opens your tee time, your card and the board.",
      "It is yours alone. Never post it in a group chat.",
      "Playing a match? Enter it with the round code.",
      "Told it opened on another phone? Ask your {organizer} for a new link.",
      "Borrowed phone? Tap [[Forget me on this phone]] when done.",
      "It also stops your tee-time alerts on that phone.",
      "On a shared phone, clear the browser history too.",
      "It works until 90 days after the event.",
      "Want tee-time alerts? On Today, tap Turn on.",
      "Turn off stops every alert on that phone, not only yours.",
      "On an iPhone, add the page to your Home Screen first.",
      "Opening from the Home Screen? Type your code once more.",
      "New link from your {organizer}? Turn alerts on again.",
    ],
  },
  {
    id: "other-devices",
    question: "I'm signed in on a phone I don't have.",
    href: "/me",
    steps: [
      "Tap the sign-out button, top right.",
      "Open Your account.",
      "Tap [[Sign out everywhere]].",
      "Every device is signed out, this one too.",
      "Sign back in with the same password.",
    ],
  },
  {
    id: "contact-support",
    question: "I'm stuck and need a person.",
    href: "/me",
    steps: [
      "Tap the sign-out button, top right.",
      "Open Your account.",
      "Under Need a hand? tap [[Contact support]].",
      "Your email app opens, ready to write to us.",
      "Say what you were doing and what you saw.",
    ],
  },
];

/** A topic's line with its [[labels]] as plain words — what the page prints. */
export function helpLineText(line: string): string {
  return line.replace(/\[\[(.+?)\]\]/g, "$1");
}

/**
 * The topics in one club's golf (2026-10-24): a golf word that differs between
 * countries is a token — `{organizer}` — and this fills it in, so a British
 * member reads "Ask your organiser". `country-words.test.ts` refuses the word
 * itself in this file.
 */
export function helpInClubWords(words: GolfWords): readonly PlayerHelpTopic[] {
  return tableInClubWords(PLAYER_HELP_TOPICS, words);
}

/** The control labels a line names. */
export function helpLineLabels(line: string): string[] {
  return [...line.matchAll(/\[\[(.+?)\]\]/g)].map((m) => m[1]);
}

/**
 * THE PLAYER'S HELP, IN ORDER (help audit, 8 Dec 2026, fix 6): the topics grouped by when a player needs them, so the
 * page is four short lists and not one of twenty-seven. `player-help.test.ts` holds every topic to exactly one group.
 */
export const PLAYER_HELP_GROUPS: readonly { title: string; ids: readonly string[] }[] = [
  { title: "Before play", ids: ["enter", "tee-time", "tees", "weeks", "pair-missing", "season", "casual", "withdraw", "joined-late", "player-link"] },
  {
    title: "On the course",
    ids: ["card", "sent", "match", "who-keeps", "end-check", "suspended", "strokes", "working", "uncarded", "knockout", "rules"],
  },
  { title: "After the round", ids: ["sign", "wrong", "board", "which-rounds-count", "money", "messages"] },
  { title: "Your account", ids: ["email-code", "other-devices", "contact-support", "switch", "no-club"] },
];

/** What a topic is searched on: its question and every line, as plain words. */
function helpHay(t: PlayerHelpTopic): string {
  return `${t.question} ${t.steps.map(helpLineText).join(" ")}`.toLowerCase();
}

/** Other ways a player says the same thing (help audit fix 7). Each pair is tried both ways. */
const HELP_SAME: readonly (readonly [string, string])[] = [
  ["offline", "no signal"],
  ["tee off", "tee time"],
  ["pull out", "withdraw"],
  ["scorecard", "card"],
  ["wrong score", "wrong"],
  ["rain", "suspended"],
];

/**
 * The topics holding every word of the query, question matches first. Under two characters: nothing. A plain filter
 * over the page's own words, as the organizer's guide search is (no model answers here, by Ajay's decision).
 */
export function searchHelp(topics: readonly PlayerHelpTopic[], query: string): PlayerHelpTopic[] {
  const q = query.toLowerCase().replace(/\s+/g, " ").trim();
  if (q.replace(/ /g, "").length < 2) return [];
  const ways = new Set([q]);
  for (const [a, b] of HELP_SAME) {
    if (q.includes(a)) ways.add(q.replace(a, b));
    else if (q.includes(b)) ways.add(q.replace(b, a));
  }
  const all = (hay: string) => [...ways].some((w) => w.split(" ").every((x) => hay.includes(x)));
  const hits = topics.filter((t) => all(helpHay(t)));
  return [...hits.filter((t) => all(t.question.toLowerCase())), ...hits.filter((t) => !all(t.question.toLowerCase()))];
}
