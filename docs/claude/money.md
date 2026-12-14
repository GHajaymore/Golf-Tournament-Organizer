# Money while a round is live

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: side games, pots, skins, Nassau, money shown mid-round. Index: `CLAUDE.md`.

## Money: what may be reported while a round is live

`money-layout.ts` opens with the rule — final only, never live. The part that is easy to get
wrong is deciding what "final" means for a bet that is not skins, and the instinct is to ask
**has the event happened**. That is the wrong question. Ask **can the amount still change**.

A birdie already made does not un-happen, which reads like a licence to pay a birdie pot as the
cards come in. It is not. The pot divides by the counts RELATIVE to each other, so one birdie on
the 3rd shows a player holding all of it and four more across the field leaves them a fifth. The
event is settled; the amount is not, and the amount is the part the ledger states. Low gross and
low net fail the same test more obviously — `lowScoreWinners` compares only the cards with the
MOST holes played, so mid-round it pays whoever is furthest round, a leader dressed as a winner.

A Nassau passes both tests and is correctly paid LIVE. `nassauNets` pays only segments
`resolveMatch` calls complete, and a finished front nine cannot be re-decided by a back nine
nobody has started. Gating it would be withholding a settled result — the opposite failure, and
just as wrong. So judge each side game on its own; they do not behave alike.

**The app says "side game", never "bet"** (Ajay, 2026-10-21: "side games will resonate with our
moto of no gambling"). On every screen, in the guide and in the player's Help, not only on the
public pages that ads land on. `public-pages-never-say-bet.test.ts` sweeps the whole of `src` for
the phrases a sentence makes of the word; `bet` as a code NAME (`bet.name`, `renameBet`) is fine.

Enforce it at the SINK, as `gameNets` now does for both the skins pots and the derived ones. The
caller that had it right — `roundMoneyFor`, which gates on `roundMoneyIsFinal` — and the caller
that had it wrong — `moneyFor`, which gates nothing — were reading the same function, so a third
written later cannot get it wrong by forgetting. Same shape as `standingRows` returning `[]` on
its first line for a manual format.

One trap when reusing the round card's finality: `matchSettled` is satisfied by a match with ONE
hole on it. That is loose enough for "which round are we on" and far too loose to release money.

What a player may still see mid-round is their EXPOSURE — `stakeFor`, which reads membership and
never touches a card. That half is honest, it is what the player walking to the first tee
actually wants, and it must stay.

**How a match ended is told to its bets** (M4, 12 Dec 2026). `MatchBet` and `NassauBet` take `startHole` (where the group
went off, Rule 3.2a(3)) and `ending` (who conceded, whether the round is closed), both REQUIRED. A concession wins the match
and loses the conceder every Nassau leg not yet decided; a leg decided on the holes stands (Rule 3.2b(1)). A nine left
unfinished by a match already won is halved at the close. `nassauWithEndings` is the one answer, for the money, the Nassau
board and the report. A Final result's nines are neither: they wait, until the tournament is completed, and one nobody gave
then pays nobody (`nassauStillOpen`, G2, 13 Dec 2026). A tournament completed before `SIDE_GAME_RULES_FROM`
keeps the money it published.

## Moved from CLAUDE.md (20 Nov 2026): Money: what may be reported while a round is live

`money-layout.ts` opens with the rule — **final only, never live.** Ask "can the amount still change", not
"has the event happened": a birdie pot, low gross and low net change as cards come in; a Nassau's completed
segments are paid live. Enforce at the SINK (`gameNets`, as `standingRows` returns `[]` for a manual
format) so a caller written later cannot forget. `matchSettled` is too loose to release money. A player may
still see their EXPOSURE (`stakeFor`). **TourneyHQ calculates and records money; it never moves it** (Hard
rule 7).

**The app says "side game", never "bet"** (Ajay, 2026-10-21: "side games will resonate with our
moto of no gambling"). On every screen, in the guide and in the player's Help, not only on the
public pages that ads land on. `public-pages-never-say-bet.test.ts` sweeps the whole of `src` for
the phrases a sentence makes of the word; `bet` as a code NAME (`bet.name`, `renameBet`) is fine.

**What money locks, and when** (Ajay, 2026-11-19; state machine PR L): nothing at launch. At COMPLETION what was OFFERED (the prize table, one prize per player, pot and contest definitions, the money mode) locks, and Reopen unlocks it; the LEDGER (who has paid, who is in, who won, the kitty, expenses, settling up, awarding a prize) never locks. Which action is on which side: `docs/claude/lock-scopes.md`, held by `every-lock-scope-is-asked.test.ts`.

**Winners & money, the settle half (R8b, 23 Nov 2026; behind the redesign switch, "building"):** `/money` draws who won each prize, the season's skins, the kitty or the ledger, and the groups' own games as a section; Prizes & side games keeps the offer. Neither page works out a figure: the ledger and the season come through `settleHalfFor` (`moneyFor`, so `gameNets`), and `the-new-money-page-reports-nothing-live.audit.test.ts` asks that loader on a round with nine holes in and expects no money (and, as its control, the money once the cards are in and the round is closed). A pot's and a contest's own card is ONE card, mounted once on Prizes & side games, and keeps who is in it, who has paid and who won: pulling those controls onto Winners & money would be a second copy of the card (the Golf Pro, R8a). Which control is drawn where: `moneyScreenOf` (`domain/money-parts.ts`).

**Skins and a pick-up (Golf Pro, 6 Dec 2026):** a skin goes to the low score among the players who HOLE OUT; a lone finisher wins it with the carry, and a hole nobody finished carries. While the round is open a blank is "not yet" and the pot stays provisional, shown as nothing (`gameNets`). Once the round is CLOSED (`stage.closedAt` or the event completed) a blank is no score: `playSkins(..., { settled: true })`, no holes left, the pot settles. A standard Stableford pick-up (recorded as net double bogey) is no score for skins either (`pickedUpHoles`). `skinsBoard` (the live board) and the pot ask the one helper `skinsRoundClosed`, so a closed round reads the same on both. An open round whose entrants have all recorded every hole is answered, pick-ups included, so its pot is final and is the pot the close pays (`everyHoleAnswered` in `services/skins-pot.ts`, 11 Dec 2026: it used to skip a hole with one finisher until the close, and the money moved). Tests: the "skins with a pick-up" cell in `matrix.test.ts`, `matrix-skins-final-is-the-close.test.ts`, `a-skins-pick-up-settles.audit.test.ts`.

**A score HOLED in the pick-up figure can win or halve the skin (A063, 11 Dec 2026):** the pick-up and a holed net double bogey are the same number, and the pot used to drop both. It now reads what the scorer said (`Scorecard.pickUpMarks` through `roundStrokes`; `holePickedUp`, `domain/pick-up-mark.ts`), and only where nothing was said does it read the figure, as before. Worked, gross, par 4, no strokes: A holes 6, B picked up (6), C holes 8: A wins; read from the figure alone C won. Every screen sends the mark since 12 Dec 2026, so the figure is read only for cards from before it, and never on a Modified Stableford round (its cards offered no pick-up before the mark). A match's or a side's card needs no mark: a ball picked up there has no figure, so every number on one is a score holed out (`everyFigureHoled`). Tests: `matrix-skins-pick-up.test.ts` (the Golf Pro's cases and all 162 ways four players can be said), `a-pick-up-is-marked.audit.test.ts` (through `moneyFor`).

**A phoned-in result is not a card (QS2/QS3, Golf Pro ruling 8 Dec 2026):** a match entered as a **Final result only** stores the card `marginToHoles` makes (so every margin reader is unchanged) and marks it in `Match.resultOnly` — JSON `{card, front, back}`, valid only while `card` equals the current `holes`, so any later write of the holes makes the mark lapse by itself (`readResultOnly`, `domain/result-only.ts`). A Nassau over a marked match pays the OVERALL from the result and each nine only as GIVEN (`playNassau(holes, startHole, resultOnly)`): a nine nobody gave is `source: "waiting"`, pays nothing, and the round's money is NOT final while it waits (9 Dec 2026, Security SHOULD 3 taken as the money rule: a nine given later moves the Nassau total, so the amount can still change). `roundMoneyFinality` counts the marked match as over (the result stands at once) and returns `ninesWaiting`; `final` is false while any waits, past the round's close (a nine played and not reported is not a walk-in, and the desk can still add it), until the tournament is completed (every score write refused). The overall still shows as "settled so far", and `/me/money` says **Waiting on the Nassau nines: Round N** (`ninesWaitingMoneyLine`). Tests: `a-waiting-nine-keeps-the-round-money-open.test.tsx`. The match is over for every other reader; a halved match with no nines is `"level"` (settled, nets nought). The Final result form asks the nines only where a Nassau side game or Nassau league points read the match (`ninesAskedFor`), and refuses three results that cannot go together (`ninesRefusal`). Every reader that builds a Nassau, a domain Match or a team pairing from a stored row passes `readResultOnly(row)`. Tests: `a-phoned-in-result-has-no-holes.test.ts` (the ruling's 14 cases) and the "phoned-in result" cell of `matrix.test.ts`.

**A closest to the pin nobody won settles at the close (11 Dec 2026):** a named contest is decided by no card, so its money moves only when it is over: its round closed, or, for one across the whole tournament (`stageId` ""), the tournament completed. `contestState` (`domain/money-layout.ts`) gives four answers: open, leading (a name before it is over, never an amount), won, and nobody won. Nobody winning is ORDINARY and is an answer: every stake goes back and the settle-up waits for it no longer. No Rule of Golf says where those stakes go; it is the Committee's to state (Committee Procedures, 5A), so the term is on the game's card from set-up (`contestLine`), and closing a round that has such a game ASKS first, by name (`roundCloseCheck`, `unwonContests`). A winner named after the close is still paid. A casual round has no Close, so there every card in is the close (`contestStatesFor`). A staked contest that is not over is named above the settle-up (`MoneyView.waitingContests`, `stillToSettle`) and holds the report's settle-up back; a free one, or one nobody is in, holds nothing. Tests: `matrix-money-finality.test.ts`, `an-unwon-contest-settles-at-the-close.audit.test.ts`.

**A disqualified winner goes back to "confirm again" (G3, 13 Dec 2026; Golf Product Lead).** A measured prize or a contest moves on ONE ruling: its own recorded winner's disqualification (`measuredGoesBack`). The app names nobody in his place, because it cannot know who was second nearest. The contest's state is then `confirm-again`: not won and not "nobody won it", so it pays, charges and gives back nothing, the round closed or not, until the committee names somebody (the same player is allowed, and the record says so) or presses **Nobody won it**. Completing the tournament decides it as it decides any other. Which contests wait is read off the record by `contestsToConfirmAgain` (`services/confirm-again.ts`): the newest `contest.confirm-again` or `contest.winners` line about that contest, whose `matchId` column holds the contest's id. What's next names the one job (`confirm-winner`). A reinstatement puts nobody back; what was given to somebody else meanwhile is asked again. Skins need nobody: `roundStrokes` drops the card. Test: `a-disqualified-winner-is-confirmed-again.audit.test.ts`.

**A ticked stake is cash in the pot (ruled 12 Dec 2026, M3).** "Who paid in" means the organizer HAS the money, so the pot is a party to the settle-up (`THE_POT`, `domain/pot-in-hand.ts`, the one function): a ticked stake is a payment made to it and it pays the winners. Four at $10, Ann takes every skin: the organizer pays Ann $40 and nobody else pays. A contest nobody won pays each ticked stake back. Asked by `gameNets` (`inHand`) and by the skins card's own list; the pot's payment can be marked settled like any other. Only where somebody TICKS: the field's opt-in pots. A casual round and a group's game are written in for everybody as they are agreed, and an everyone-in pot has no tick, so there the players settle with each other, as does a tournament completed before 12 Dec 2026.

**Leaving after playing is not a refund (M6, 12 Dec 2026).** An everyone-in game has no row for its players, so a player who withdrew or was disqualified after playing took the stake with them. `keepDefaultStakes` writes it down as taken the moment they leave: a pot on every round they have a card in, a contest on every round they PLAYED (`whoPlayed`: a card, a side's card, a match card, or a hole recorded in their match), and only a group's game they were offered. The same two answers are who each charges once the round is over: a pot the cards settle takes a stake from whoever handed one in, and the closest to the pin on a match day scored hole by hole is a pot of everybody who played it; it used to be empty.

**Money follows the person (M7, 12 Dec 2026).** `whoHoldsMoney` (`services/playing-history.ts`) is everybody with a bill, a share, a payment, a settlement or a stake taken: they are never deleted (`hasPlayingHistory`), and `moneyPeople` keeps their name and figure whatever their entry says, the waiting list included. `onePerson` (`domain/one-person.ts`) reads an entry somebody LEFT as their other one (same address AND same name), in the settle-up and the round money; two live entries are two people. The golf still reads the two entries apart.

**A card in dispute holds every pot it is in (11 Dec 2026).** Its strokes can still change, so the amount can. While the round is open: a skins pot is provisional and says "a card in this pot is in dispute" (`SkinsPotView.inDispute`); low gross, low net, birdies, eagles and twos pay nothing (`gameNets`; `sidePotStates` says why); the match and the Nassau on a disputed match have decided nothing (`onBoard`, as the boards read it). "In it" is every entrant, one who has since withdrawn included; a dispute of somebody outside a skins pot does not hold it. A match or team card is in dispute when its MATCH is (`Match.scoreStatus`, through `roundStrokes`). Settling the dispute, or closing the round or the tournament, releases it. A contest is not held: a person names its winner. Test, every amount by hand: `pots-wait-for-a-dispute.audit.test.ts`.

**Who a pot is still waiting for is `roundFieldFor` (`services/round-field.ts`)**, asked by the skins pot, the derived pots and the round's own card. **Where a card pot may be staked is `perPlayerPotRefusal(round)`**: not on one ball for the side, nor on a gross four-ball, best ball or shamble kept on one card for the side, which names no player; a round scored by hand may, since its players keep their own cards. Only turning a pot ON is refused, so one already staked can come off. **A match that is over is money won** and shows as settled so far while the round's other pots wait (`settledBets`), and is no longer counted as a stake.

**The report prints who pays whom only when it is the last word (12 Dec 2026, H1 10 and H6 8).** `MoneyView.gamesWait` (any staked pot or bet that can still change, a group's own included) with `waitingContests` is the one answer; a closed round's unfinished match pays nobody and holds nothing (`nassauStillOpen`). Shared costs turned off takes the settle-up off the report too; a casual round keeps its own. The match bet has a line of its own, read off the Nassau's rows. Test: `the-report-settles-when-nothing-can-change.audit.test.ts`.

**A payment is recorded once, and always counts in full (12 Dec 2026, H6 2 and 3, and the review of it).** `recordSettlement` takes an identical payment again only where the ledger owes that much again. `paymentNets` counts every recorded payment whole, whatever is still to be played: for a day a payment was held back while ANY priced game was open, and with a Sunday pot waiting Friday's $30 for dinner vanished from Saturday's settle-up and somebody who owed $30 read as square. The amounts cannot tell a reopened pot from a second dinner, so the screens say a game is still open (`stillToSettle`) and the arithmetic stays true to the cash. To hold a payment for its own reopened game, the payment must first record which games were final when it was made. Tests: `every-payment-counts.test.ts`, `a-payment-is-recorded-once.audit.test.ts`.

**A card with a hole picked up wins no low gross or low net (golf ruling 6, 12 Dec 2026).** `lowScoreWinners` asks `cardGrossTotal` with the round's `saidPickedUp`; `PotCard.pickedUp` is required. Only a pick-up somebody SAID leaves a card out: a card from before the mark plays for the pot on its figures, the gross the board shows. The stake stays in, and where every card has one the stakes go back. Tests: `derived-games.test.ts`, `a-pick-up-wins-no-low-score.audit.test.ts`.

**The currency stays once money is recorded (H6 7, 12 Dec 2026).** `services/money-recorded.ts` is the one answer: a bill, a payment, a kitty line or a stake, and anything priced once the tournament is launched. The club's own is refused, by name, while a tournament with money follows it. Test: `the-currency-stays-once-money-is-recorded.audit.test.ts`.

**Won and still to play for are never the same money (H1 7 to 9 and 13, 12 Dec 2026).** A round not final shows the match, the Nassau and the pots `gameNets` has paid (`settledBets`), and `stakeFor` leaves those out. A bet on the match has no entries: its stake is each player's matches still out (`matchBetsOut`). An everyone-in list leaves out a player marked out of an open week (`playedOnceRoundIsOver`). Test: `a-player-sees-what-is-still-to-play-for.audit.test.ts`.

**Who is shown the money is asked once, and the arithmetic does not know (14 Dec 2026).** Screens read `services/money-shown.ts`, which is told the viewer; `expenses.ts` works everything out for everybody as before and is handed a `PlayerLens` that only decides what is shown. A player sees the field's pots, his own group's and any game he is in or has asked into (`seesPot`), and his own balance and payments; nothing of another group's, not even a count. Staff see every pot, balance and winner, because they settle the day. While the organizer keeps the standings from players, low gross and low net over the field wait for them (`ranksTheBoard`), for their winner too, the settle-up says it is not final, and payments worked out over the games are not listed, since they would name who is up. His own won and lost on the holes is always his. A casual round shows the whole of it to everybody in it. Tests: `a-private-board-is-private-everywhere.test.ts` and `.audit.test.ts`, `a-player-keeps-his-own-figures.test.tsx`.
