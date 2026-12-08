"use client";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { bringIntoView } from "@/lib/bring-into-view";
import { useId, useState } from "react";
import { ConfirmButton } from "./ConfirmButton";
import { RoundPicker } from "./RoundPicker";
import { saveSkinsPot, setSkinsEntrants, removeSkinsPot, confirmSkinsEntry } from "@/app/actions/skins";
import { renameBet } from "@/app/actions/bet-name";
import FieldInfo from "@/components/FieldInfo";
import { SCOPE_LABEL, type SkinsScope } from "@/lib/domain/skins-pot";
import { useMoney } from "@/components/CurrencyProvider";
import { moneyBoxRefusal } from "@/lib/domain/money-format";
import { MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { Icon } from "./Icon";
import { useAction } from "./useAction";

/**
 * The skins pot on one week of a league.
 *
 * Two jobs, in the order they happen: staff record who paid in, then the
 * screen shows what that produced. The second half shows its working — pot,
 * carry, every hole, every payout — because a payout figure with no arithmetic
 * behind it is exactly what a club will not trust.
 *
 * TourneyHQ works this out and writes it down. It never moves the money.
 */

export interface SkinsRound {
  stageId: string;
  label: string;
}

export interface SkinsHole {
  hole: number;
  playerId: string | null;
  value: number;
  carried: boolean;
}

export interface SkinsShare {
  playerId: string;
  skins: number;
  wonCents: number;
  stakeCents: number;
  netCents: number;
}

export interface SkinsView {
  buyInCents: number;
  /** What the pot is played for when it is not money. See the schema. */
  stakeNote: string;
  net: boolean;
  scope: SkinsScope;
  /** How many holes the round is; optional so a view built without it still asks. */
  roundHoles?: number;
  entrantIds: string[];
  /** Asked to join and not paid — not in the pot until somebody takes it. */
  pendingIds: string[];
  /**
   * Everyone in the pot who is out of the field, and the word said beside the
   * name — "(withdrawn)", "(disqualified)", "(waitlisted)" — exactly as the pot
   * service sends it (`outOfThePotsField`, `whyNotPlaying`; B59 N2, N3). Kept
   * ticked in the picker, never offered as an ask to take.
   *
   * The card holds NO status word of its own and works out nobody's status: it
   * had a "(withdrawn)" fallback, a second copy of the rule that would have
   * called a waitlisted payer withdrawn. `SkinsPotView` carries this as
   * required, so every real pot sends it; optional here only so a hand-built
   * view still draws (it then marks nobody).
   */
  leftWords?: Record<string, string>;
  field: Array<{ id: string; name: string; playing: boolean }>;
  result: {
    potCents: number;
    claimedSkins: number;
    unclaimedSkins: number;
    carryCents: number;
    provisional: boolean;
    shares: SkinsShare[];
  } | null;
  transfers: Array<{ fromPlayerId: string; toPlayerId: string; cents: number }>;
  nameById: Record<string, string>;
  holes: SkinsHole[];
}

/** Cents to a plain amount. No currency symbol: clubs are not all in one country. */
/** Digits only — the column labels the currency — but the right digits: see
 *  useMoney().plain, which asks how many minor units this currency has. */

export function SkinsPotClient({
  rounds,
  activeStageId,
  view,
  groupKey = "",
  groupLabel = "",
  locked = false,
}: {
  /**
   * The pot's definition is shut (the machine's \`money\` lock: a completed tournament, drawn by
   * \`ScopeLockBanner\` on the screen). Saving or removing the pot ask it; who is in it and who has paid
   * never do.
   */
  locked?: boolean;
  rounds: SkinsRound[];
  activeStageId: string;
  view: SkinsView;
  /**
   * Whose pot this card is. Empty is the FIELD's, which is what every existing
   * caller renders and what this component has always shown.
   *
   * Passed straight through to all three writes rather than defaulted at the
   * action: a card that DISPLAYS one group's pot and SAVES to another's is
   * precisely the overwrite the group key exists to prevent, and it would look
   * correct on screen the whole time.
   */
  groupKey?: string;
  /** What to call it, when it is a group's rather than the field's. */
  groupLabel?: string;
}) {
  // A society is not a club, and this screen says so. See OrgProfileProvider.
  const org = useOrgProfile();
  /**
   * `money` here is the PLAIN figure, for the input and the table's columns;
   * `withSymbol` is for the sentences. The columns carried no currency at all
   * and the labels did not name it either, so a casual round's "5.00" said
   * nothing about which money (Ajay, 2026-10-04). The headings carry the
   * symbol now, and the pot and settle-up lines read in full.
   */
  const { plain: money, money: withSymbol, symbol, parse: parseBuyIn } = useMoney();
  const { pending, error, run } = useAction();
  // One per game on the screen, so each game's captions name its own boxes.
  const fid = useId();
  const [buyIn, setBuyIn] = useState(money(view.buyInCents));
  const [scope, setScope] = useState<SkinsScope>(view.scope);
  const [picking, setPicking] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState("");
  /* A refused name is said in the rename box, where Save name was pressed — not at the foot of
     the card, a screen below — and the box stays open with what was typed (2026-10-21). */
  const [renamePressed, setRenamePressed] = useState(false);
  // Prefilled from who has returned a card, so it is a tick-through rather
  // than twenty names typed out — but nothing counts until staff save it.
  const [chosen, setChosen] = useState<string[]>(() =>
    view.entrantIds.length > 0 ? view.entrantIds : view.field.filter((f) => f.playing).map((f) => f.id),
  );

  /* The buy-in's refusal, said beside its Save — the card's own line is at its foot, below the
     table and the settle-up (the text-box crawl, 2026-10-21: "abc" saved as nothing, unsaid). */
  const [setupPressed, setSetupPressed] = useState(false);
  const [setupError, setSetupError] = useState("");
  const saveSetup = () => {
    setSetupPressed(true);
    const cents = parseBuyIn(buyIn);
    const refused = moneyBoxRefusal(buyIn, cents, MAX_EXPENSE_CENTS);
    setSetupError(refused ?? "");
    if (refused) return;
    run(
      () =>
        saveSkinsPot(activeStageId, {
          buyInCents: cents,
          net: view.net,
          scope,
          groupKey,
        }),
      () => setSetupPressed(false),
    );
  };
  const setupRefusal = setupPressed ? setupError || error : "";

  /** A status word, not a money word: why a paid name is no longer playing — the pot's, never ours. */
  const leftWords = view.leftWords ?? {};
  const left = new Set(Object.keys(leftWords));
  const name = (id: string) => {
    const n = view.nameById[id] ?? "—";
    return left.has(id) ? `${n} ${leftWords[id]}` : n;
  };
  /**
   * The picker: the field as it stands, then everyone who left it with a stake
   * already in (B59 N2). The second half is listed ticked, because it is ticked
   * — their money is in — and unticking one is the record of handing it back.
   * Without them here their id rode along in `chosen` unseen, and nobody could
   * untick a refund.
   */
  const inField = new Set(view.field.map((f) => f.id));
  const paidLeavers = view.entrantIds
    .filter((id) => left.has(id) && !inField.has(id))
    .map((id) => ({ id, name: view.nameById[id] ?? "—", playing: false, left: true }));
  const pickable = [...view.field.map((f) => ({ ...f, left: left.has(f.id) })), ...paidLeavers];
  /** An ask from somebody who has since left is not money anybody should take. */
  const asks = view.pendingIds.filter((id) => !left.has(id));
  const r = view.result;
  /**
   * Played for something that is not money — a pint, lunch, pride.
   *
   * The skins are still worked out and still shown; there is simply no figure
   * on them. This gates the money COLUMNS rather than the result, which is the
   * distinction that had to be made: the whole block below hung on
   * `r.potCents > 0`, so a pot with no cash in it showed nobody who had won a
   * single hole. The promise made when the round was set up — "scored and
   * settled the same way, the app just won't put a figure on it" — would have
   * been broken on the one screen that matters.
   */
  const forSomethingElse = view.stakeNote.trim().length > 0;

  return (
    <div className="card elev-sm" style={{ gap: 14, marginTop: 16 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span className="card-title" style={{ fontSize: 15 }}>
          {/* The group's name leads when there is one, because on a page of
              several pots "Skins — net" four times over names nothing. */}
          {/* And the nine, when it is not all eighteen: a group's front-nine
              and full-round pots read identically, one above the other. */}
          {`${groupLabel ? `${groupLabel} — ` : ""}Skins — ${view.net ? "net" : "gross"}${
            // Not on a nine-hole round: the stored scope names nothing there.
            view.roundHoles !== 9 && view.scope !== "full" ? ` · ${SCOPE_LABEL[view.scope]}` : ""
          }`}
        </span>
        {/*
          Renaming, offered only on a NAMED bet.

          The club's own pot has no name to change — its identity is "the
          club's" rather than anything somebody typed — so there is nothing
          here to offer on it. See actions/bet-name.ts: renaming moves every
          game under the name at once, because a crew running skins and a
          birdie pot as one bet settles as one bet.
        */}
        {groupKey && !renaming && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: 13, padding: "2px 8px" }}
            onClick={() => {
              setNewName(groupKey);
              setRenaming(true);
            }}
          >
            Rename
          </button>
        )}
        <FieldInfo label="the skins pot">
          <p>
            Every hole is a prize, won only outright. Tie a hole and nobody takes it — its value
            rolls into the next one, which is why a skins game can be decided on the last hole by
            somebody who has won nothing all day.
          </p>
          <p>
            TourneyHQ works out who is owed what and writes it down. It does not take or move any
            money.
          </p>
        </FieldInfo>
        {/* Returns to the screen it is ON. This card is rendered on Prizes and
            on Side games, and the hard-coded `/prizes?round=` it used to
            carry threw a fourball's organizer onto the club's money screen. */}
        <RoundPicker
          rounds={rounds}
          activeStageId={activeStageId}
          style={{ marginLeft: "auto", maxWidth: 260 }}
        />
      </div>

      {renaming && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="field" style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor={`${fid}-rename`}>What to call it</label>
            <input
              id={`${fid}-rename`}
              className="input"
              value={newName}
              maxLength={40}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !newName.trim() || newName.trim() === groupKey}
            onClick={() => {
              setRenamePressed(true);
              run(
                () => renameBet(activeStageId, groupKey, newName.trim()),
                () => {
                  setRenaming(false);
                  setRenamePressed(false);
                },
              );
            }}
          >
            Save name
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setRenaming(false);
              setRenamePressed(false);
            }}
          >
            Cancel
          </button>
          {renamePressed && error && (
            <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
              <Icon name="warning-circle" /> {error}
            </p>
          )}
          <p className="text-muted" style={{ fontSize: 13, margin: 0, flexBasis: "100%", lineHeight: 1.5 }}>
            Every game under this name moves with it, and nobody loses their place — the people who
            have paid stay paid.
          </p>
        </div>
      )}

      {/* ── Setup ─────────────────────────────────────────────────────── */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div className="field" style={{ width: 120 }}>
          <label htmlFor={`${fid}-buyin`}>Buy-in ({symbol})</label>
          <input id={`${fid}-buyin`} className="input" inputMode="decimal" value={buyIn} onChange={(e) => setBuyIn(e.target.value)} />
        </div>
        {/* What was agreed instead of money, shown where the money would be.
            An empty buy-in box on its own says "nobody has priced this yet",
            which is a different thing and the one somebody would go and fix.

            Saving a buy-in replaces it, and says so: a pot carries money or a
            note, never both, and that is enforced where the stake is written
            rather than argued about here. */}
        {forSomethingElse && (
          <p
            className="text-muted"
            style={{ fontSize: 13, margin: "0 0 8px", flexBasis: "100%", lineHeight: 1.5 }}
          >
            Playing for <b style={{ color: "var(--color-text)" }}>{view.stakeNote}</b> — no money on
            this one. Putting a buy-in in above turns it into a money game.
          </p>
        )}
        {/* NOT ASKED OF A NINE-HOLE ROUND. There is only the nine: "All 18",
            "Front 9" and "Back 9" all played the same holes, and each used
            to save its own pot beside the last. */}
        {view.roundHoles !== 9 && (
          <div className="field" style={{ width: 150 }}>
            <label htmlFor={`${fid}-holes`}>Holes</label>
            <select id={`${fid}-holes`} className="input" value={scope} onChange={(e) => setScope(e.target.value as SkinsScope)}>
              {(["full", "front", "back"] as const).map((s) => (
                <option key={s} value={s}>{SCOPE_LABEL[s]}</option>
              ))}
            </select>
          </div>
        )}
        <button type="button" className="btn btn-primary" disabled={pending || locked} onClick={saveSetup}>
          Save
        </button>
        {setupRefusal && (
          <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
            <Icon name="warning-circle" /> {setupRefusal}
          </p>
        )}
      </div>

      {/* ── Who paid in ───────────────────────────────────────────────── */}
      <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="card-kicker">
            In the pot — {view.entrantIds.length} {view.entrantIds.length === 1 ? "player" : "players"}
          </span>
          <FieldInfo label="who is in the pot">
            <p>
              Entered by whoever collected the money, not taken from who is playing. Plenty of
              players play the round and stay out of the skins, and entering somebody who never paid
              would make the settlement wrong.
            </p>
            <p>The list starts from whoever has returned a card — untick anyone who is out.</p>
          </FieldInfo>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: "2px 10px", fontSize: 13, marginLeft: "auto" }}
            onClick={() => setPicking((o) => !o)}
          >
            {picking ? "Cancel" : "Change"}
          </button>
        </div>

        {!picking && view.entrantIds.length > 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            {view.entrantIds.map(name).join(", ")}
          </p>
        )}
        {!picking && view.entrantIds.length === 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            Nobody yet. Add whoever put money in.
          </p>
        )}

        {/*
          People who have asked to get in and not paid yet.

          Shown here because an ask nobody is shown is an ask that was never
          made — the player tapped a button on their phone and, without this,
          nothing would ever appear to anybody who could act on it. They are
          NOT in the pot until somebody takes the cash: the figures above count
          confirmed stakes only, which is why this sits below them rather than
          among them.
        */}
        {!picking && asks.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <span className="card-kicker">Asked to join</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
              {asks.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="btn btn-secondary touch-target"
                  disabled={pending}
                  style={{ fontSize: 13, padding: "6px 12px" }}
                  onClick={() => {
                    setSetupPressed(false);
                    run(() =>
                      confirmSkinsEntry(activeStageId, view.net, view.scope, groupKey, id, true),
                    );
                  }}
                >
                  {/* A sentence, so the amount carries its currency — this card's own rule (see `withSymbol`
                      above). It read "take 5.00": five of what, on the one button here that is about
                      taking somebody's money. Found by the first browser test to ask into a pot (2026-10-13). */}
                  {name(id)} — take {withSymbol(view.buyInCents)}
                </button>
              ))}
            </div>
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
              Their money isn&rsquo;t in yet, so they are not in the pot. Tap when they hand it over.
            </p>
          </div>
        )}

        {picking && (
          <div style={{ marginTop: 8 }}>
            <div style={{ display: "grid", gap: 4, gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
              {pickable.map((f) => (
                <label key={f.id} className="radio" style={{ fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(f.id)}
                    onChange={(e) =>
                      setChosen((prev) => (e.target.checked ? [...prev, f.id] : prev.filter((x) => x !== f.id)))
                    }
                  />
                  <span className="dot" />
                  {f.name}
                  {f.left ? (
                    <span className="text-muted" style={{ fontSize: 13 }}> {leftWords[f.id]}</span>
                  ) : (
                    !f.playing && <span className="text-muted" style={{ fontSize: 13 }}> (no card)</span>
                  )}
                </label>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending}
                onClick={() => {
                  // view.scope, not a default: these entrants belong to THIS
                  // game, and a league night has four on the same round.
                  setSetupPressed(false);
                  run(() => setSkinsEntrants(activeStageId, view.net, view.scope, chosen, groupKey));
                  setPicking(false);
                }}
              >
                Save who paid in
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pending}
                // A leaver ticked in stays ticked: their stake is in, and handing it back is its own untick.
                onClick={() =>
                  setChosen((prev) => [
                    ...view.field.filter((f) => f.playing && !left.has(f.id)).map((f) => f.id),
                    ...prev.filter((id) => left.has(id)),
                  ])
                }
              >
                Everyone with a card
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── The money ─────────────────────────────────────────────────── */}
      {r && (r.potCents > 0 || forSomethingElse) && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <span className="card-kicker">{forSomethingElse ? "The skins" : "The pot"}</span>
          {/* The arithmetic, in full. A payout with no working shown is the
              thing a club checks against cash in a hand and distrusts. */}
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 10px", lineHeight: 1.6 }}>
            {forSomethingElse ? (
              <>
                <b style={{ color: "var(--color-text)" }}>{r.claimedSkins + r.unclaimedSkins} skins</b>
                {r.unclaimedSkins > 0 ? `, ${r.unclaimedSkins} of them unclaimed` : ""}, played for{" "}
                {view.stakeNote}.
              </>
            ) : (
              <>
                {view.entrantIds.length} × {withSymbol(view.buyInCents)} ={" "}
                <b style={{ color: "var(--color-text)" }}>{withSymbol(r.potCents)}</b> over{" "}
                {r.claimedSkins + r.unclaimedSkins} skins
                {r.unclaimedSkins > 0 ? `, ${r.unclaimedSkins} of them unclaimed` : ""}.
                {/* WHAT THE UNCLAIMED ONES DO, because the reader can do the
                    other sum and get a different answer.

                    `potCents` divides by the skins actually WON — see
                    `skins-pot.ts`, which is deliberate: the week goes out in
                    full and carries nothing forward. The sentence above stops
                    at "70.00 over 18 skins, 2 of them unclaimed", which invites
                    70 ÷ 18 = 3.89 a skin and a 27.22 payout for a seven-skin
                    winner. The table beside it says 30.62.

                    Read off the demo on 2026-09-15. Nothing was wrong with the
                    money; the working shown was missing the one line that makes
                    it add up, on a card whose whole purpose is to show the
                    working. */}
                {r.unclaimedSkins > 0 && r.claimedSkins > 0 ? (
                  <>
                    {" "}
                    A hole nobody won outright carries into the next one, so the pot divides by the{" "}
                    {r.claimedSkins} skins actually won — the unclaimed ones widen every winner&rsquo;s
                    share rather than being held back.
                  </>
                ) : null}
              </>
            )}
          </p>

          {r.provisional && (
            <p style={{ fontSize: 13, margin: "0 0 10px", color: "var(--color-accent-200)" }}>
              <Icon name="warning-circle" /> Provisional — some holes have no score yet.
            </p>
          )}

          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left" }}>Player</th>
                  <th style={{ textAlign: "center" }}>Skins</th>
                  {/* Three columns of zeroes is worse than no columns: it
                      reads as a settled game in which nobody won anything. */}
                  {!forSomethingElse && <th style={{ textAlign: "right" }}>Won ({symbol})</th>}
                  {/* NO "IN" COLUMN. Every entrant puts in the same buy-in
                      (`skinsPot`), and the line above already says it —
                      "4 × $10.00". A fifth column repeating it on every row
                      pushed Net, the figure each player reads for, past the
                      edge of a 393px phone (2026-10-07). */}
                  {!forSomethingElse && <th style={{ textAlign: "right" }}>Net ({symbol})</th>}
                </tr>
              </thead>
              <tbody>
                {[...r.shares]
                  .sort((a, b) =>
                    // Ordered by what the table is actually about. With no
                    // money on it every `netCents` is 0, so sorting by it
                    // leaves the winner wherever the alphabet put them.
                    forSomethingElse
                      ? b.skins - a.skins || name(a.playerId).localeCompare(name(b.playerId))
                      : b.netCents - a.netCents || name(a.playerId).localeCompare(name(b.playerId)),
                  )
                  .map((s) => (
                    <tr key={s.playerId}>
                      <td>{name(s.playerId)}</td>
                      <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>{s.skins}</td>
                      {!forSomethingElse && (
                        <>
                          <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money(s.wonCents)}</td>
                          <td
                            data-net
                            style={{
                              textAlign: "right",
                              fontVariantNumeric: "tabular-nums",
                              fontWeight: 500,
                              color: s.netCents < 0 ? "var(--color-danger)" : "var(--color-accent-2-200)",
                            }}
                          >
                            {s.netCents > 0 ? "+" : ""}{money(s.netCents)}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {/* THE MONEY NOBODY WON, WHICH IS ONLY EVER ONE CASE.
              This asked `r.carryCents > 0` and told the organizer to "carry it
              into next week by entering it as the carry there". `carryCents`
              has exactly one producer and it is the literal `0` — a week
              settles on its own and carries nothing forward, which is the whole
              point of dividing by the skins won — so the paragraph could never
              render and the instruction in it described a feature that is not
              there.

              What IS reachable is a day where no hole was won outright at all.
              `potCents` then divides by equal weights, so every player gets
              their stake back, and saying so is the difference between a table
              of zeroes that looks broken and one that is obviously right. */}
          {r.claimedSkins === 0 && r.potCents > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
              No hole was won outright, so there is nothing to divide — everyone takes back exactly
              what they put in.
            </p>
          )}
        </div>
      )}

      {/* ── Settling up ───────────────────────────────────────────────── */}
      {view.transfers.length > 0 && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="card-kicker">Settling up</span>
            <FieldInfo label="settling up">
              <p>
                The shortest set of payments that squares everybody, rather than every player paying
                every other. TourneyHQ does not handle the money — this is the list to settle by
                whatever means the {org.noun} already uses.
              </p>
            </FieldInfo>
          </div>
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
            {view.transfers.map((t, i) => (
              <li key={i}>
                {name(t.fromPlayerId)} pays {name(t.toPlayerId)}{" "}
                <b style={{ fontVariantNumeric: "tabular-nums" }}>{withSymbol(t.cents)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && !(renaming && renamePressed) && !setupPressed && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      {/* Only offered once somebody has paid in — which is exactly why it
          takes two presses. `view.scope`, not the picker's `scope`: this
          removes the pot being SHOWN, and the picker may have been moved
          without saving. */}
      {view.entrantIds.length > 0 && (
        <ConfirmButton
          className="btn btn-ghost"
          style={{ alignSelf: "flex-start", fontSize: 13 }}
          label="Remove this pot"
          title="Remove this pot"
          confirmLabel="Remove the pot"
          note={`${view.entrantIds.length} ${view.entrantIds.length === 1 ? "person has" : "people have"} paid in.`}
          disabled={pending || locked}
          onConfirm={() => {
            setSetupPressed(false);
            run(() => removeSkinsPot(activeStageId, view.net, view.scope, groupKey));
          }}
        />
      )}
    </div>
  );
}
