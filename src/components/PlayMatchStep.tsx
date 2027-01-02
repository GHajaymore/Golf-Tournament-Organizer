"use client";
import { useEffect, useState, useTransition } from "react";
import { EndCheckPanel, FollowRefresh, KeepingBar, MatchFollow } from "./PlayGroupKeeping";
import { MatchKeeper } from "./MatchKeeper";
import { MatchStrokeKeeper } from "./MatchStrokeKeeper";
import { Shell, type PlayProps } from "./PlayShell";
import { ConfirmButton } from "./ConfirmButton";
import { forgetUnsent, usePlayKeeper } from "./usePlayKeeper";
import { cardOpen } from "@/lib/play-files";
import type { CardCell } from "@/lib/domain/card-write";
import type { HoleResult } from "@/lib/domain/types";
import type { ResultOnly } from "@/lib/domain/result-only";
import { matchWord } from "@/lib/domain/card-write";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import type { DrawnSides, KeptAt } from "@/lib/domain/match-card-base";
import type { SaveFrom } from "@/lib/domain/save-order";
import { leavePlay, savePlayMatchHoles, savePlayMatchResult, savePlayMatchCard } from "@/app/actions/play";

/**
 * `/play`'s match card — its own file (S5, 11 Dec 2026), downloaded only for a match; `PlayClient`
 * opens it.
 *
 * NOTHING IN IT IS LAZY. A phone following the match takes it over, and a scorer's card moves to
 * another phone, in the middle of a round: every way this screen can be drawn is in the one file.
 */
export function PlayMatchStep(props: PlayProps) {
  const [pending, startTransition] = useTransition();
  const { role, following, refusedBy, keeperOpts, heardKeeper, onKept } = usePlayKeeper(props.group);
  /** The ball on screen, when the scorer keeps every ball of a match on stroke cards (`strokeBalls`). */
  const [ball, setBall] = useState(props.playerId ?? "");

  useEffect(() => {
    cardOpen.now = true;
    return () => {
      cardOpen.now = false;
    };
  }, []);

  /**
   * THE CARD MOVED TO ANOTHER PHONE: this one's unsent holes are forgotten, as `PlayCardStep` does
   * for a stroke card — they can never be sent now, and a copy left behind would go out the day this
   * phone took the card back, over everything entered since.
   */
  useEffect(() => {
    if (refusedBy === null) return;
    forgetUnsent(props.stageId ?? "play", [
      props.playerId ?? "code",
      ...(props.partners ?? []).map((p) => p.id),
      ...(props.match ? [`match-a:${props.match.id}`, `${props.playerId ?? "code"}:${props.match.id}`] : []),
      // Every ball the scorer kept on a match kept on stroke cards.
      ...(props.match ? (props.strokeBalls ?? []).map((b) => `${b.id}:${props.match!.id}`) : []),
    ]);
    // Once, when the refusal arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusedBy]);

  const leave = () => startTransition(async () => { await leavePlay(); window.location.reload(); });
  // A cup's second nine is another round with its own code, and the way
  // to it was a "Sign out" at the foot of the page.
  const next = (
    <button
      type="button"
      className="btn btn-secondary"
      style={{ minHeight: 44 }}
      disabled={pending}
      onClick={leave}
    >
      Enter another round code
    </button>
  );
  const footer = (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, ...(props.frame ? { flexWrap: "wrap" } : {}) }}>
      {/* Never "playing as" whoever's name opened a tapped match: that card
          is the match, the same for both sides (`matchCardFor`). A stroke
          card is one player's, and says whose. */}
      <span className="text-muted" style={{ fontSize: 13 }}>
        {following
          ? "Following this match"
          : props.strokeCard
            ? `Keeping ${props.playerName}'s card`
            : "Keeping this match for both sides"}
      </span>
      {/* The new look: it asks first, as on a stroke card (`PlayCardStep`). */}
      {props.frame ? (
        <ConfirmButton label="Sign out" title="Sign out" icon="sign-out" confirmLabel="Yes, sign out" keepLabel="Stay" className="btn" style={{ marginLeft: "auto", fontSize: 13, minHeight: 44 }} onConfirm={leave} />
      ) : (
        <button type="button" className="btn" style={{ marginLeft: "auto", fontSize: 13, padding: "4px 10px" }} onClick={leave}>
          Sign out
        </button>
      )}
    </div>
  );
  const otherMatches = props.otherMatches?.map((o) => ({ href: `/play?m=${encodeURIComponent(o.id)}`, label: o.label }));

  /**
   * THE MATCH, ON A ROUND KEPT BY ONE SCORER PER GROUP (2026-11-05, phase 2):
   * the line above says who keeps it; the keeper's saves carry the epoch and
   * a refusal because the card moved flips this phone to following; a phone
   * that follows sees the match read-only; and every phone sees the end-of-
   * round check once the match is decided.
   */
  const matchBar =
    props.group && role ? (
      <KeepingBar
        view={props.group}
        role={role}
        refusedBy={refusedBy}
        boardHref={props.boardHref}
        onKept={onKept}
      />
    ) : null;
  const matchCheck = props.endCheck ? <EndCheckPanel check={props.endCheck} /> : null;
  /** The pair this page draws. One that does not say names nobody, and its cards are sent with none. */
  const sides: DrawnSides = props.sides ?? { ids: ["", ""], names: [props.match?.aName ?? "", props.match?.bName ?? ""] };
  /** Whose phone this is: the code's own player, whoever's ball is on the screen. */
  const keptAt: KeptAt | null =
    props.playerId && props.eventId && props.stageId
      ? { door: "code", playerId: props.playerId, eventId: props.eventId, stageId: props.stageId, matchWord: props.matchWord ?? matchWord("other") }
      : null;
  const drawnHere = { sides, drawnAgain: props.drawnAgain ?? false, kept: keptAt };
  const keptHoles = async (matchId: string, holes: HoleResult[], readHoles: HoleResult[], seen?: Sides, madeIn?: string, from?: SaveFrom) => {
    const res = await savePlayMatchHoles(matchId, holes, { ...keeperOpts(), readHoles, seen, madeIn, from });
    heardKeeper(res);
    return res;
  };
  const keptResult = async (matchId: string, winner: "A" | "B" | "H", margin: string, nines?: ResultOnly | null, startedFrom?: HoleResult[][], seen?: Sides, madeIn?: string, concession?: string, unpressed?: boolean, from?: SaveFrom) => {
    // The Nassau's nines where the form asked them (QS2). Every card it may have left at the club goes, not only the first.
    const res = await savePlayMatchResult(matchId, winner, margin, { ...keeperOpts(), startedFrom, seen, madeIn, concession, unpressed, from }, nines);
    heardKeeper(res);
    return res;
  };
  /**
   * A MATCH-CARD SAVE NAMES THE CARD THE SCREEN READ. The keeper (`MatchStrokeKeeper`) holds it — the card as the
   * server last said it held it, taken into its own screen after each accepted save — and hands it here as `read`,
   * so a stale phone writes only the holes it changed and never over a newer hole (`writeWhatChanged`).
   */
  const keepMatchCard = async (matchId: string, strokes: CardCell[], read: CardCell[], seen?: Sides, madeIn?: string, from?: SaveFrom, extra?: { playerId?: string }) => {
    const res = await savePlayMatchCard(matchId, strokes, { ...keeperOpts(), ...extra, read, seen, madeIn, from });
    heardKeeper(res);
    return res;
  };
  const keptCard = (matchId: string, strokes: CardCell[], read: CardCell[], seen?: Sides, madeIn?: string, from?: SaveFrom) => keepMatchCard(matchId, strokes, read, seen, madeIn, from);

  if (following && props.match) {
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        <div style={{ marginBottom: 14 }}>
          <div className="page-kicker">{props.roundLabel} · {props.eventName}</div>
        </div>
        {matchBar}
        <FollowRefresh />
        <MatchFollow match={props.match} holes={props.holes || props.match.holes.length || 18} firstHole={props.firstHole ?? 1} />
        {matchCheck}
        {footer}
      </Shell>
    );
  }

  // A round the organizer keeps on stroke cards (`matchKeptBy`): the holder's
  // own ball, and the app works the match out. Never both cards on one round.
  /**
   * THE SCORER KEEPS EVERY BALL (2026-11-05): one card a ball, picked by name.
   * Every card stays mounted — hidden when not picked — so each keeps its own
   * queue running (`usePendingCard`), and a hole tapped just before switching
   * is still sent. Each save names its ball and carries the epoch.
   */
  const balls = role === "keeper" && props.strokeBalls && props.strokeBalls.length > 1 ? props.strokeBalls : null;
  if (props.strokeCard && balls) {
    const shown = balls.some((b) => b.id === ball) ? ball : balls[0].id;
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        {matchBar}
        <div role="group" aria-label="Whose card" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {balls.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`btn btn-name ${b.id === shown ? "btn-primary" : "btn-secondary"}`}
              aria-pressed={b.id === shown}
              style={{ minHeight: 48 }}
              onClick={() => setBall(b.id)}
            >
              {b.name}
            </button>
          ))}
        </div>
        {balls.map((b) => (
          // A region named for the ball; the others hidden AND inert — out of
          // the accessibility tree and out of reach of a tap or a label — yet
          // mounted, so each ball's offline queue keeps running.
          <section
            key={b.id}
            aria-label={`${b.name}'s card`}
            hidden={b.id !== shown}
            inert={b.id !== shown}
            data-ball={b.id}
          >
            <MatchStrokeKeeper
              {...drawnHere}
              match={props.match!}
              card={b.card}
              holes={props.holes ?? 18}
              pars={props.pars ?? []}
              yards={props.yards ?? []}
              strokeIndex={props.strokeIndex ?? []}
              firstHole={props.firstHole ?? 1}
              voiceEntry={props.voiceEntry}
              submitWhole={props.submitWhole}
              stageId={props.stageId ?? "play"}
              holderId={b.id}
              holderName={b.name}
              ballOf={b.name}
              roundLabel={props.roundLabel}
              eventName={props.eventName}
              otherMatches={otherMatches}
              save={async (matchId, strokes, read, seen, madeIn, from) => {
                return keepMatchCard(matchId, strokes, read, seen, madeIn, from, { playerId: b.id });
              }}
              next={next}
              footer={footer}
            />
          </section>
        ))}
        {matchCheck}
      </Shell>
    );
  }

  if (props.strokeCard) {
    return (
      <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
        {matchBar}
        <MatchStrokeKeeper
          {...drawnHere}
          match={props.match!}
          card={props.strokeCard}
          holes={props.holes ?? 18}
          pars={props.pars ?? []}
          yards={props.yards ?? []}
          strokeIndex={props.strokeIndex ?? []}
          firstHole={props.firstHole ?? 1}
          voiceEntry={props.voiceEntry}
          submitWhole={props.submitWhole}
          stageId={props.stageId ?? "play"}
          holderId={props.playerId ?? "code"}
          holderName={props.playerName ?? "You"}
          roundLabel={props.roundLabel}
          eventName={props.eventName}
          otherMatches={otherMatches}
          save={keptCard}
          next={next}
          footer={footer}
        />
        {matchCheck}
      </Shell>
    );
  }

  // The one match card, shared with the player app — see `MatchKeeper`.
  return (
    <Shell brand={props.brand} notice={props.expiryNotice} short={props.expiryShort} boardHref={props.boardHref}>
      {matchBar}
      <MatchKeeper
        {...drawnHere}
        match={props.match!}
        holes={props.holes}
        pars={props.pars}
        yards={props.yards}
        strokeIndex={props.strokeIndex}
        cardStrokeIndex={props.cardStrokeIndex}
        firstHole={props.firstHole}
        matchShots={props.matchShots}
        submitWhole={props.submitWhole}
        stageId={props.stageId}
        roundLabel={props.roundLabel}
        eventName={props.eventName}
        otherMatches={otherMatches}
        saveHoles={keptHoles}
        saveResult={keptResult}
        next={next}
        footer={footer}
      />
      {matchCheck}
    </Shell>
  );
}
