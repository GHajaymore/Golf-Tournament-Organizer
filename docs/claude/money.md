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

**A score HOLED in the pick-up figure can win or halve the skin (A063, 11 Dec 2026):** the pick-up and a holed net double bogey are the same number, and the pot used to drop both. It now reads what the scorer said (`Scorecard.pickUpMarks` through `roundStrokes`; `holePickedUp`, `domain/pick-up-mark.ts`), and only where nothing was said does it read the figure, as before. Worked, gross, par 4, no strokes: A holes 6, B picked up (6), C holes 8: A wins; read from the figure alone C won. Team and match cards keep no such mark and are still read from the figure. Tests: `matrix-skins-pick-up.test.ts` (the Golf Pro's cases and all 162 ways four players can be said), `a-pick-up-is-marked.audit.test.ts` (through `moneyFor`).

**A card in dispute holds every pot it is in (11 Dec 2026).** Its strokes can still change, so the amount can. While the round is open: a skins pot is provisional and says "a card in this pot is in dispute" (`SkinsPotView.inDispute`); low gross, low net, birdies, eagles and twos pay nothing (`gameNets`; `sidePotStates` says why); the match and the Nassau on a disputed match have decided nothing (`onBoard`, as the boards read it). "In it" is every entrant, one who has since withdrawn included; a dispute of somebody outside a skins pot does not hold it. A match or team card is in dispute when its MATCH is (`Match.scoreStatus`, through `roundStrokes`). Settling the dispute, or closing the round or the tournament, releases it. A contest is not held: a person names its winner. Test, every amount by hand: `pots-wait-for-a-dispute.audit.test.ts`.

**Who a pot is still waiting for is `roundFieldFor` (`services/round-field.ts`)**, asked by the skins pot, the derived pots and the round's own card. **Where a card pot may be staked is `perPlayerPotRefusal(round)`**: not on one ball for the side, nor on a gross four-ball, best ball or shamble kept on one card for the side, which names no player; a round scored by hand may, since its players keep their own cards. Only turning a pot ON is refused, so one already staked can come off. **A match that is over is money won** and shows as settled so far while the round's other pots wait (`settledBets`), and is no longer counted as a stake.
