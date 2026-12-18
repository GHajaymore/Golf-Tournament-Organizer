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

**Skins and a pick-up (Golf Pro, 6 Dec 2026):** a skin goes to the low score among the players who HOLE OUT; a lone finisher wins it with the carry, and a hole nobody finished carries. While the round is open a blank is "not yet" and the pot stays provisional, shown as nothing (`gameNets`). Once the round is CLOSED (`stage.closedAt` or the event completed) a blank is no score: `playSkins(..., { settled: true })`, no holes left, the pot settles. A standard Stableford pick-up (recorded as net double bogey) is no score for skins either (`pickedUpHoles`). `skinsBoard` (the live board) and the pot ask the one helper `skinsRoundClosed`, so a closed round reads the same on both. Tests: the "skins with a pick-up" cell in `matrix.test.ts`, `a-skins-pick-up-settles.audit.test.ts`.

**A stake the organizer holds is never asked for again (money finding A1, 8 Dec 2026):** a pot's entrants are stakes IN the pot (`potMembership`'s `entrants`; a ticked entry is "the organizer has the cash"), so by the time a pot settles every stake it charges has already changed hands. A pot's RESULT is still won less stake (the round's payout sheet says so), but what is LEFT folds each held stake in as a payment already made: the player +stake, the holder -stake (`heldStakeNets`, `domain/held-stakes.ts`). The holder is a party to the list (`STAKE_HOLDER_ID`, named "The pot (stakes held)": no "organizer" written by hand), so three $10 stakes with Ann winning every skin read "The pot (stakes held) pays Ann $30", never "Bea pays Ann $10"; Mark settled records it (`recordSettlement` takes the holder as one party). WHO holds is one rule, `stakesAreHeld`: a pot the club runs for its field, yes; a casual round (its players set games up between themselves, and starting one ticks everybody in) or a group's own game, no: those settle between the players as before ("Cat pays Bea $10"). `gameNets` holds a pot's stakes at the very line its result is added, so a pot not yet final holds nothing on the list either; the skins card settles through `settleWithHeldStakes`. A Nassau and "the match" hold no stake. Tests: `a-held-stake-is-not-asked-for-again.audit.test.ts`, the cash cell in `matrix.test.ts`, `held-stakes-are-counted-in-one-place.test.ts`; the money rules version moved to `m131j5af`.

**The pot is a PARTY to the handovers and never a PERSON (F-g, the Principal Engineer's ruling, 8 Dec 2026):** one ledger, one `settle()`, the pot that holds ticked stakes one more party in it, so the tin pays the winners and empties exactly (never a second, separate settle-up). But it is never a row in `people` / `standing`, never counted among who owes, never in a round's or a report's standing. ONE place answers both questions (`domain/held-stakes.ts`): `partyKindOf(id)` ("pot" or "player"; every handover's `fromKind` / `toKind` is stamped by it in `moneyFor`, never a literal) and `peopleAndPot(nets)` (the people, and what the pot still has to pay out; `moneyFor` is its one caller, so `standing` is people only and `pot: null | { name, toPayOutCents }` is its own line). With a pot, the people sum to `pot.toPayOutCents`, not to nought. Screens group the lines by kind: **From the pot** first (the secretary's job), then **Between players**; the report prints "The pot (stakes held) pays out $X." under the people. A viewer who does not read everybody (R9) receives no pot figure. `recordSettlement` REFUSES the pot as a payee for everybody, staff included (a stake goes in by the tick and nothing else; S1, Security review owed); the pot as payer is recorded by staff or by the player it pays (`mayMarkPaid`). The sentence above a list with a pot says the winners are paid from it and nobody is asked for it again (`settleUpSentence(collector, held)`, `held` required). A line may read "The pot pays Cat $5" when Cat won nothing from that pot (somebody's debt to Cat routed through the tin): correct cash, as Splitwise reads. Still Ajay's: whether a tick means the club HAS the money or only "in" (pe-fg-pot-party-8dec.md §3); #1586 is held on it. Tests: the "pot is a party" cell in `matrix.test.ts`, `who-pays-whom.audit.test.ts`, `a-held-stake-is-not-asked-for-again.audit.test.ts` (S1), `the-rich-report.audit.test.ts`, `held-stakes-are-counted-in-one-place.test.ts`.

**Who pays whom, one reader (golf money Phase 1, PR 2, Dec 2026):** every screen that shows the settle-up asks `whoPaysWhom({ eventId, viewer })` (`services/who-pays-whom.ts`; the pure half, rules and words, in `domain/who-pays-whom.ts`), never `moneyFor` or `roundMoneyFor` directly. It calls each ONCE and works out no figure: its handovers ARE `moneyFor(...).transfers` (netted into few payments, at most one fewer than the people in it, no amount changed; `settle` is greedy and NOT always the fewest: two owed $6 and $4, three owing $4, $3 and $3, takes 4 where 3 would do) and its people ARE `standing` (held by `who-pays-whom.audit.test.ts`), so `services/expenses.ts` is not edited. It adds the gate. **State** (R1, R13): nothing, waiting, so-far, complete, from its own three queries of the pot tables (`buyInCents > 0`); a round with a staked contest is final only once the committee has closed it (`Stage.closedAt`, or the tournament Completed) AND the winner is named; a staked contest on the whole event (`stageId` "") is never "still to come" and is final at Completed. **Who receives what** (R9, R12): staff, Split shared costs and a casual round read everybody; a player of a club's default mode or a kitty RECEIVES only their own figure, their own paid records and their own row on each round, and no handover at all. Applied on the server, because `MoneyClient` and `RoundMoney` take their whole prop. The viewer is built only by `moneyViewerOf(session, "screen" | "action")` (screens the previewed role, actions the real one), and no display name is passed on. The one sentence above the list is `settleUpSentence` (the Golf Pro's words, S15), in the outfit's own word for who collected. The sink keeps R13 too since PR 2c (#1579): a contest whose winner is named pays only once it is final (`contestFinalityFor`, `contestMoneyIsFinal`), and the organizer's contest card says "Leading" with no amount until then (`contestWinnerLine`). Known and left for its own PR: the tournament report's player audience still reads `moneyFor` whole (it is to ask `whoSeesWhatIn`). Sweeps: `who-pays-whom-has-one-reader.test.ts` and the settle-importer rule in `money-is-worked-out-in-one-place.test.ts`; cell: "who pays whom" in `matrix.test.ts`.
