"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveSkinsPot } from "@/app/actions/skins";
import { saveSideGame } from "@/app/actions/side-games";
import { DERIVED_LABEL, DERIVED_HELP } from "@/lib/domain/derived-games";
import { PersonChip } from "@/components/PersonChip";
import { useMoney } from "@/components/CurrencyProvider";
import { nameHold, type NameHold } from "@/lib/domain/bet-name";
import { STAKE_NOTE_MAX } from "@/lib/domain/quick-match";
import { Icon } from "./Icon";
import { ScopeLockMark } from "./ScopeLockBanner";
import { useCaughtUp } from "./useAction";
import { bringIntoView } from "@/lib/bring-into-view";
import { MoreInfo } from "./MoreInfo";
import RoomLink from "./RoomLink";
import { roomOf, type WhereToChange } from "@/lib/domain/game-press";

/**
 * A bet between whoever wants in, across whatever fourballs they are in.
 *
 * The shapes of side game this app runs are the ones that actually happen: the
 * club's (the organizer's), one fourball's own, and THIS — the two, three or
 * six players who agreed something on the first tee. Before it existed the
 * last could only be done by an organizer setting up a field pot and ticking
 * six of forty names, which is why it was done on paper and settled in a group
 * chat.
 *
 * PLAYERS start these, not the organizer. The organizer configures the
 * tournament's money; a bet between two people in a fourball is theirs, and
 * `requirePotAccess` is the rule that says so for the skins pot and the derived
 * games alike.
 *
 * It is a named game rather than a new concept: the name is its group key, so
 * it settles, carries and pays exactly like every other pot, and lands in the
 * same one number per player at the end.
 *
 * ONE PRESS (piece D: the Principal Engineer's "one press" design and its Amendment; Golf's "Gaps decided" (a) and "Piece D:
 * consent and wording", 23 Dec 2026): the game AND the people ticked travel together (`{ start: { playerIds } }`), written all or
 * nothing, so there is no "Started it, but couldn't add everyone". A start over a game already standing under that name is refused at
 * the door, in one sentence ending with the room that game's box is in, drawn here as a link.
 *
 * A PLAYER starts it with himself in, ticked and fixed, and may tick only people who already hold a row under EXACTLY that name in
 * the store of the kind chosen (`under`): what the door counts as their own word. Nobody else is offered, so the form never offers a
 * tick the door refuses. Staff are offered the field, as before.
 *
 * The app works the money out and writes it down. It never moves it.
 */

/** The line under a player's list (Golf, "Piece D: consent and wording" 1). */
const PLAYER_LINE = "You start it with yourself in. The organizer can add anybody else.";
/** What a player is told when it is started (the design, A1). */
const STARTED_YOU_ARE_IN = "Started. You\u2019re in.";

/** The people of one game the viewer is shown, under its name, by the store it is kept in (the design, A2). */
export type PeopleUnder = { name: string; store: "skins" | "side"; people: string[] };

/**
 * What can be started here, and nothing else.
 *
 * A Nassau is deliberately absent: it is a bet inside a match between two
 * players, not a pot with entrants, so offering it in a picker of "who is in"
 * would ask a question it has no answer to.
 */
const GAMES = [
  {
    kind: "skins",
    label: "Skins",
    help: "Low score wins the hole. Ties carry to the next one.",
  },
  { kind: "birdies", label: DERIVED_LABEL.birdies, help: DERIVED_HELP.birdies },
  { kind: "eagles", label: DERIVED_LABEL.eagles, help: DERIVED_HELP.eagles },
  { kind: "twos", label: DERIVED_LABEL.twos, help: DERIVED_HELP.twos },
  { kind: "low-net", label: DERIVED_LABEL["low-net"], help: DERIVED_HELP["low-net"] },
  { kind: "low-gross", label: DERIVED_LABEL["low-gross"], help: DERIVED_HELP["low-gross"] },
] as const;

export function SideBetStart({
  stageId,
  field,
  /**
   * Names already taken on this round, PER GAME, so two bets cannot collide
   * silently — and so two games that should coexist are not refused.
   *
   * The store keys a game on (round, kind, name), so the same crew running
   * both skins and a birdie pot under one name is not a clash at all: it is
   * two rows that settle together, which is the point of sharing the name.
   * Refusing it was the old check being too strict. A kind of `"*"` reserves
   * a name across every game — that is what a tee-sheet group name is, because
   * an ad-hoc bet borrowing it would silently narrow its own audience to that
   * fourball.
   */
  taken,
  /**
   * The round's tee sheet, so people can be picked from where they are playing.
   *
   * Optional: a casual round with no draw published is still a round people bet
   * on, and it falls back to the plain field list. Anyone not on the sheet is
   * still offered — a bet does not require having been drawn.
   */
  groups = [],
  locked = false,
  asPlayer,
  playerId,
  under = [],
}: {
  /**
   * Who is starting it: a player (`/me/money`, and Side games seen as a player) starts it with himself in and is offered only the
   * people of `under`; staff are offered the field. Required, so no page can forget to say which.
   */
  asPlayer: boolean;
  /** The player's own entry, when `asPlayer`: the form is not drawn for a player without one (he could not be in it). */
  playerId?: string;
  /**
   * The people of each game the viewer is SHOWN on this round, by name and store, already cut to the field. A game he is not shown
   * gives the form nothing: no name, no count, no people.
   */
  under?: PeopleUnder[];
  /**
   * The games' definitions are shut (the machine's `money` lock: a completed tournament, drawn by
   * `ScopeLockBanner` on the screen): a game cannot be started. Reopen is the way out.
   */
  locked?: boolean;
  stageId: string;
  field: Array<{ id: string; name: string }>;
  taken: NameHold[];
  groups?: Array<{ name: string; playerIds: string[] }>;
}) {
  const { parse } = useMoney();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  const [error, setError] = useState("");
  /** The room a refusal names, as a link: where this person has the box of the game standing under that name. */
  const [where, setWhere] = useState<WhereToChange | null>(null);
  const [started, setStarted] = useState(false);
  const [name, setName] = useState("");
  const [game, setGame] = useState<string>("skins");
  const [buyIn, setBuyIn] = useState("5");
  /**
   * Whether the bet is in money, or in whatever the group agreed instead.
   *
   * The round's own setup screen asks this; this one could only take cash, so
   * the same agreement was refused on the screen NEARER to where it is made —
   * three of you on the 9th fairway deciding the loser buys lunch.
   *
   * Money stays the default, because a bet started here usually is one.
   */
  const [stakeKind, setStakeKind] = useState<"money" | "other">("money");
  /** What they are playing for, when it is not money — "a pint", "lunch". */
  const [stakeNote, setStakeNote] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const trimmed = name.trim();
  // Taken, and WHY — the two reasons need two different sentences, and the
  // rule lives in domain/bet-name so this and the server cannot disagree.
  const held = nameHold(trimmed, game, taken);
  const clash = !!held;
  const byId = new Map(field.map((p) => [p.id, p]));
  /**
   * A player's offer: the people of a game under EXACTLY the name typed (the door matches exactly; `nameHold`'s case-blind match is
   * for the clash only), in the store of the kind chosen, in the field, and never himself.
   */
  const store = game === "skins" ? "skins" : "side";
  const offered = asPlayer
    ? [...new Set(under.filter((u) => u.store === store && u.name === trimmed).flatMap((u) => u.people))]
        .filter((id) => id !== playerId)
        .map((id) => byId.get(id))
        .filter((p): p is { id: string; name: string } => !!p)
    : [];
  const me = asPlayer && playerId ? byId.get(playerId) ?? null : null;
  /** Who the press names: a player himself and whoever of his offer he ticked; staff whoever they ticked. */
  const naming = asPlayer && playerId ? [playerId, ...offered.filter((p) => picked.has(p.id)).map((p) => p.id)] : [...picked];
  // Two people minimum for staff: a game against yourself has no one to win it from, and every hole would carry to the end and pay
  // you back your stake. A player starts it with himself in; the others put their own names down and he ticks them in.
  const valid = trimmed.length > 0 && !clash && (asPlayer ? naming.length > 0 : picked.size > 1);

  /**
   * The picker, laid out the way the round is.
   *
   * Names in a flat alphabetical list of forty is a list you scan; names under
   * the group they are teeing off in is a list you recognise, because the
   * people you are betting with are the people you are walking with. Anyone
   * not on the sheet lands in a final bucket rather than disappearing.
   */
  const drawn = new Set(groups.flatMap((g) => g.playerIds));
  const buckets: Array<{ name: string; players: Array<{ id: string; name: string }> }> = [
    ...groups
      .map((g) => ({
        name: g.name,
        players: g.playerIds.map((id) => byId.get(id)).filter((p): p is { id: string; name: string } => !!p),
      }))
      .filter((b) => b.players.length > 0),
    {
      name: groups.length > 0 ? "Not drawn" : "",
      players: field.filter((p) => !drawn.has(p.id)),
    },
  ].filter((b) => b.players.length > 0);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** One tap for the commonest case: the fourball you are standing in. */
  const addAll = (ids: string[]) =>
    setPicked((prev) => {
      const next = new Set(prev);
      const allIn = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allIn) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const create = () => {
    setError("");
    setWhere(null);
    startTransition(async () => {
      const parsed = parse(buyIn);
      /**
       * One or the other, resolved before either write.
       *
       * A blank description still counts as an answer: somebody who picked
       * "Something else" has said the thing that matters — this is not for
       * money — and being refused for not naming the pint would be the screen
       * arguing with them.
       */
      const forOther = stakeKind === "other";
      const cents = forOther ? 0 : Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      const note = forOther ? stakeNote.trim() || "Not for money" : "";
      const ids = naming;

      // Two different stores because they are two different games, not one
      // with a flag: a skins pot carries and a birdie pot does not, and the
      // arithmetic for each lives with its own rows. The name is the same
      // group key either way, which is what makes them settle together. Either
      // way ONE press: the game and the people in it, or neither.
      const made = caughtUp(
        game === "skins"
          ? await saveSkinsPot(stageId, { buyInCents: cents, net: true, scope: "full", groupKey: trimmed, stakeNote: note, start: { playerIds: ids } })
          : await saveSideGame(stageId, game, cents, trimmed, note, { start: { playerIds: ids } }),
      );
      if (!made.ok) {
        setError(made.error ?? "Couldn't start that.");
        setWhere(made.where ?? null);
        return;
      }

      setStarted(asPlayer);
      setOpen(false);
      setName("");
      setStakeNote("");
      setPicked(new Set());
      router.refresh();
    });
  };

  // A player with no entry of his own could not be in a game he starts: the page draws no form for him, and neither does this.
  if (asPlayer && !me) return null;

  if (!open) {
    return (
      <>
      {started && (
        <p role="status" style={{ fontSize: 13, margin: "16px 0 0" }}>
          <Icon name="check-circle" /> {STARTED_YOU_ARE_IN}
        </p>
      )}
      <button
        type="button"
        className="btn btn-secondary touch-target"
        style={{ marginTop: 16, alignSelf: "flex-start" }}
        disabled={locked}
        onClick={() => {
          setStarted(false);
          setOpen(true);
        }}
      >
        <Icon name="plus" /> Start a side game
      </button>
      {locked && <ScopeLockMark />}
      </>
    );
  }

  const chosen = GAMES.find((g) => g.kind === game) ?? GAMES[0];

  return (
    <section className="card elev-sm" style={{ marginTop: 16, gap: 12 }}>
      <span className="card-title" style={{ fontSize: 15 }}>Start a side game</span>
      <MoreInfo short="Pick the game, who's in, and what it's for: money or something else.">
        Yours to set up, no organizer needed. A game played for money settles like every other pot,
        into the same one number.
      </MoreInfo>

      <div>
        <span className="card-kicker">The game</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {GAMES.map((g) => (
            <button
              key={g.kind}
              type="button"
              className={`btn ${game === g.kind ? "btn-primary" : "btn-secondary"}`}
              style={{ fontSize: 13, padding: "6px 12px" }}
              aria-pressed={game === g.kind}
              onClick={() => setGame(g.kind)}
            >
              {g.label}
            </button>
          ))}
        </div>
        <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
          {chosen.help}
        </p>
      </div>

      {/* THE SAME QUESTION THE ROUND ITSELF ASKS, and it has to be here too.
          A round could be set up for a pint while the bet started halfway down
          the 9th fairway could only be priced in cash — the same agreement,
          refused on the screen nearer to where it is actually made. */}
      <div>
        <span className="card-kicker">What for</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          {(["money", "other"] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`btn ${stakeKind === k ? "btn-primary" : "btn-secondary"}`}
              style={{ fontSize: 13, padding: "6px 12px" }}
              aria-pressed={stakeKind === k}
              onClick={() => setStakeKind(k)}
            >
              {k === "money" ? "Money" : "Something else"}
            </button>
          ))}
        </div>
        {stakeKind === "other" && (
          <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
            Settled the same way, with no figure on it. Whatever you agreed is between you.
          </p>
        )}
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div className="field" style={{ flex: 1, minWidth: 180 }}>
          <label htmlFor="side-bet-name">What to call it</label>
          <input
            id="side-bet-name"
            className="input"
            value={name}
            maxLength={40}
            placeholder="Saturday sweep"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {stakeKind === "money" ? (
          <div className="field" style={{ width: 120 }}>
            <label htmlFor="side-bet-buyin">Buy-in</label>
            <input
              id="side-bet-buyin"
              className="input"
              inputMode="decimal"
              value={buyIn}
              onChange={(e) => setBuyIn(e.target.value)}
            />
          </div>
        ) : (
          <div className="field" style={{ width: 180 }}>
            <label htmlFor="side-bet-note">
              Playing for <span className="text-muted" style={{ fontWeight: 400 }}>— optional</span>
            </label>
            <input
              id="side-bet-note"
              className="input"
              value={stakeNote}
              maxLength={STAKE_NOTE_MAX}
              placeholder="a pint"
              onChange={(e) => setStakeNote(e.target.value)}
            />
          </div>
        )}
      </div>

      {held && (
        <p className="form-error">
          {held.kind === "*" ? (
            <>
              {held.name} is a group out on the course, and that game is theirs to run. Give yours
              its own name.
            </>
          ) : (
            <>
              There is already a {chosen.label.toLowerCase()} game called that on this round. Give
              this one its own name.
            </>
          )}
        </p>
      )}

      <div>
        <span className="card-kicker">Who is in</span>
        {asPlayer && me ? (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
              {/* His own name, ticked and fixed: a game he starts has him in it. */}
              <PersonChip name={me.name} on disabled onClick={() => {}} />
              {offered.map((p) => (
                <PersonChip key={p.id} name={p.name} on={picked.has(p.id)} onClick={() => toggle(p.id)} />
              ))}
            </div>
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
              {PLAYER_LINE}
            </p>
          </>
        ) : (
          <>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
          {buckets.map((b, i) => {
            const ids = b.players.map((p) => p.id);
            const allIn = ids.every((id) => picked.has(id));
            return (
              <div key={b.name || `bucket-${i}`}>
                {b.name && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      marginBottom: 6,
                      minWidth: 0,
                    }}
                  >
                    <span className="text-muted" style={{ fontSize: 13, minWidth: 0 }}>
                      {b.name}
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ fontSize: 13, padding: "2px 8px" }}
                      onClick={() => addAll(ids)}
                    >
                      {allIn ? "None" : "All"}
                    </button>
                  </div>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {b.players.map((p) => (
                    <PersonChip
                      key={p.id}
                      name={p.name}
                      on={picked.has(p.id)}
                      onClick={() => toggle(p.id)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <MoreInfo short="Two players or ten, from any group." style={{ marginTop: 8 }}>
          Once there are names in it, only the people in it can change it.
        </MoreInfo>
          </>
        )}
      </div>

      {error && (
        <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> <Refusal words={error} where={where} />
        </p>
      )}

      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          style={{ flex: 2 }}
          disabled={pending || locked || !valid}
          onClick={create}
        >
          {asPlayer ? (naming.length > 1 ? `Start it with ${naming.length}` : "Start it") : picked.size > 1 ? `Start it with ${picked.size}` : "Pick at least two"}
        </button>
      </div>
    </section>
  );
}

/**
 * A refusal in words, its room a link when the door named one (`where`): "… Change it on Side games." with "Side games" the way
 * there. The words are the door's, whole; only the room is drawn as a link, and only where it is said.
 */
function Refusal({ words, where }: { words: string; where: WhereToChange | null }) {
  const room = where ? roomOf(where) : "";
  const at = where ? words.lastIndexOf(room) : -1;
  if (!where || at < 0) return <>{words}</>;
  return (
    <>
      {words.slice(0, at)}
      <RoomLink href={where.href}>{room}</RoomLink>
      {words.slice(at + room.length)}
    </>
  );
}
