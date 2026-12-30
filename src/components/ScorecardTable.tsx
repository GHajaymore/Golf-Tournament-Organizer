"use client";
import { useEffect, useId, useRef, useState } from "react";
import { toParText } from "@/lib/domain/stroke";
import { cardWorking, type HandicapParts } from "@/lib/domain/figure-working";
import { useFormatting } from "./ClubFormatting";
import { cardGrossTotal } from "@/lib/domain/card-gross";
import { cardHeading } from "@/lib/domain/card-heading";
import { scoreMark, scoreWord, type TypedScore } from "@/lib/domain/score-payload";
import { useTypedScore } from "./useTypedScore";
import type { PointsTable } from "@/lib/domain/card-points";
import { useDistanceWords } from "./DistanceUnitProvider";
import { holeNumber } from "@/lib/domain/hole-number";
import type { HoleSync } from "@/lib/domain/pending-card";
import { HoleSyncMark, holeSyncSaid } from "./HoleSync";

/**
 * A scorecard, the way a scorecard looks.
 *
 * Every hole, the reference rows a player checks against, and the totals — out,
 * in, and the whole round — with gross AND net side by side. There were two
 * grids in this app and neither had all of it: the organizer's showed yards,
 * par, stroke index and a gross total but never the shots a player receives or
 * the net they produce, and the player's card had no grid at all, only one
 * hole at a time. A player who wants to check their card against the paper one
 * could not.
 *
 * One component now, so the console and the phone print the same card. It
 * renders read-only by default and takes `onSet` to become editable, which is
 * the only real difference between the two uses.
 *
 * The shots are the part worth having: a dot in the box on the holes where
 * this player gets a stroke, from the server's own allocation, with the net
 * for the hole small beneath the gross. A net figure with no working shown is
 * a number a player has to take on trust — and they will not; here the working
 * is on the hole it happens, the way a paper card marks it.
 */

/**
 * The club's mark as a scorecard needs it: a name, a logo, an optional second
 * line, and nothing else.
 *
 * Declared here rather than importing `Brand` from OrgBrand, and exported so
 * every screen that puts a card on the page threads the same shape. `Brand`
 * also carries `monogram` and `showAttribution`, which belong to a sidebar mark
 * and mean nothing on a scorecard — taking the whole type would invite somebody
 * to render a TourneyHQ credit onto a club's card.
 */
export interface CardBrand {
  name: string;
  logoUrl?: string;
  secondary?: string;
}

/**
 * ONE HOLE ON A CARD — the box a score is read from or typed into.
 *
 * Exported because the match card in `ScoreEntryClient` is NOT this table and
 * should not be made into it. That grid holds two players against one set of
 * reference rows, which is what lets a match be read across; rendering it as
 * two `ScorecardTable`s would give it two headings, two Par rows, two S.I.
 * rows and two totals blocks, and the thing a referee actually does with it —
 * compare the two rows hole by hole — would be gone. Merging the TABLES would
 * be a worse card in service of a tidier file.
 *
 * The CELL is the part that was genuinely written twice, and the part that can
 * drift without anybody seeing: the class, the mark, the parse and the name a
 * screen reader is given. `scoreMark` and `parseStroke` already made two of
 * those one; this makes the other two one as well.
 *
 * The read-only branch is a `span` rather than a disabled input, deliberately.
 * A disabled input is skipped by screen readers and greyed by the browser, and
 * an approved card is not a broken form — it is a record.
 */
export function ScoreCell({
  hole,
  value,
  par,
  shots = 0,
  net = null,
  who = "",
  shotsFor = "",
  onSet,
  firstHole = 1,
  pickedUp = false,
  onPickUp,
  onExplain,
  explained = false,
  explainId,
}: {
  /**
   * HOW THIS HOLE'S STROKES WERE WORKED OUT (2026-10-24): called when the box
   * is pressed (a read card) or entered (a card being typed), so the card's
   * working line says why this hole has the dots it has. Absent, the cell is
   * exactly what it was.
   */
  onExplain?: () => void;
  /** This hole's working is the one on show. */
  explained?: boolean;
  /** The working line's id, for `aria-describedby` / `aria-controls`. */
  explainId?: string;
  /**
   * This ball picked up here, shown as the "X" a paper card carries — and typed
   * as one where `onPickUp` is given: match play (2026-10-06), a Stableford card
   * (A063) and a partner's own ball in a four-ball. Absent on every card that is
   * holed out, so no medal grid reads an X.
   */
  pickedUp?: boolean;
  onPickUp?: (on: boolean) => void;
  /** Zero-based, as the arrays are. The label says the course's number for it. */
  hole: number;
  /** The course's number for index 0 — 10 on a back nine (`firstHoleOf`). */
  firstHole?: number;
  value: number | null;
  par?: number;
  /**
   * Strokes this player receives here, drawn as a dot in the corner of the
   * box. Every grid passes it now — a net card shows the shot where it falls
   * rather than on a separate row (Ajay, 2026-09-24: "dots inside the score
   * box"). The match grid always did, because two players receive different
   * numbers and a shared row could not say so.
   */
  shots?: number;
  /**
   * The net score for this hole — gross less the shots received here — shown
   * small beneath the gross on a read card. Null when there is no net to show:
   * an empty hole, a level card, or a box being typed into. This is the other
   * half of "gross AND net per hole".
   */
  net?: number | null;
  /** Named when one grid holds more than one player's row. */
  who?: string;
  /** What the shots tooltip calls the player — usually a short label. */
  shotsFor?: string;
  /** Provided when the card is being filled in rather than read. */
  onSet?: (value: number | null) => void;
}) {
  /**
   * The one name this control is given.
   *
   * A single-player card says "Hole 3, par 4" — its heading already says
   * whose card it is. A grid with two rows in it has to say which row, or a
   * screen reader hears eighteen identical boxes twice over.
   */
  const label = `${who ? `${who}, hole` : "Hole"} ${holeNumber(hole, firstHole)}${par ? `, par ${par}` : ""}`;
  // No mark of a score nobody made: the figure beside a pick-up is the handicap's.
  const mark = pickedUp ? "" : scoreMark(value, par);
  const shotsId = useId();
  const shown = pickedUp ? "X" : String(value ?? "");
  const entry = useTypedScore(label, shown);
  /** What the dots say, in words (the dots are `aria-hidden`): "receives 1 shot". */
  const shotWords =
    shots > 0
      ? `receives ${shots} shot${shots === 1 ? "" : "s"}`
      : shots < 0
        ? `gives back ${-shots} shot${shots === -1 ? "" : "s"}`
        : "";
  /** A read cell's whole name: who, hole, par, then the score, its word, the shots and the net. */
  const word = scoreWord(value, par);
  const said =
    pickedUp
      ? `${label}: ${["picked up", shotWords].filter(Boolean).join(", ")}`
      : value != null
      ? `${label}: ${[String(value), word.toLowerCase(), shotWords, net != null ? `net ${net}` : ""].filter(Boolean).join(", ")}`
      : label;

  /**
   * ONE SCORE, THEN THE NEXT HOLE — which is what makes this card
   * fillable in one pass and why the separate "type the whole card"
   * box is gone.
   *
   * Without it, typing a card meant tapping eighteen boxes on a phone,
   * and that is what the typed box existed to avoid: a second place to
   * enter the same scores, in a different notation, on the same screen.
   * Ajay, 2026-09-21: "this is not making any sense … make it simple."
   * The simple version is that the card behaves like a card.
   *
   * Only on a COMPLETE score, so it cannot run away mid-number. A 1 may be
   * the start of a 10, 11 or 12, so it waits for the next figure (an ace is
   * moved on from by hand, or with Tab); every other score is finished. It
   * used to move on from a 1 as well, and the 0 of a 10 was typed by going
   * back to it, which is the very press that now replaces a held score (C0).
   *
   * `data-score-cell` rather than a ref array: the cells are rendered
   * by a nested component per hole, and a query against the card's own
   * inputs is one line where threading refs through is a prop on every
   * row. It reads the live DOM in an event handler, never during
   * render.
   */
  const moveOn = (strokes: number, from: HTMLInputElement) => {
    if (strokes === 1) return;
    entry.done();
    const card = from.closest("table");
    if (!card) return;
    const cells = Array.from(card.querySelectorAll<HTMLInputElement>("input[data-score-cell]"));
    const next = cells[cells.indexOf(from) + 1];
    next?.focus();
    next?.select();
  };

  const dots =
    shots !== 0 ? (
      <span
        /* HOW MANY, not merely that there are some. This printed one dot
           whatever the number, so a player receiving TWO shots on the
           stroke-index-1 hole — an ordinary twenty-shot difference — saw the
           same mark as somebody receiving one. A stroke a plus handicap GIVES
           BACK is a "+" (2026-10-24): it printed nothing, so the one hole a
           plus player's net is worse than their gross carried no mark at all. */
        title={
          shots > 0
            ? `${shotsFor || who || "This player"} receives ${shots} shot${shots === 1 ? "" : "s"} here`
            : `${shotsFor || who || "This player"} gives back ${-shots} shot${shots === -1 ? "" : "s"} here`
        }
        aria-hidden
        data-shots={shots}
        style={{
          position: "absolute",
          top: 1,
          right: 3,
          color: "var(--color-accent-200)",
          fontSize: 11,
          lineHeight: 1,
          letterSpacing: -1,
          pointerEvents: "none",
        }}
      >
        {shots > 0 ? "•".repeat(shots) : "+".repeat(-shots)}
      </span>
    ) : null;

  if (!onSet) {
    const box = {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      minWidth: 30,
      fontVariantNumeric: "tabular-nums",
    } as const;
    return (
      <td style={{ padding: 2, position: "relative" }}>
        {onExplain ? (
          // A read card's box is pressed to hear why its hole has the strokes
          // it has — a button, so a keyboard reaches it and a phone can hit it.
          <button
            type="button"
            className={`sc-score${mark} sc-explain touch-target`}
            aria-label={`${label}${pickedUp ? ", picked up" : value != null ? `, ${value}` : ""}${shots !== 0 ? `, ${Math.abs(shots)} ${shots > 0 ? "received" : "given back"}` : ""} — how its strokes were worked out`}
            aria-expanded={explained}
            aria-controls={explainId}
            onClick={onExplain}
            // The finger's 44px where the pointer is one (`--tap-min`), the
            // grid's 30px at a desk.
            style={{ ...box, minHeight: "var(--tap-min, 30px)", background: "transparent", border: 0, color: "inherit", font: "inherit", cursor: "pointer" }}
          >
            {pickedUp ? "X" : (value ?? "–")}
          </button>
        ) : (
          <span className={`sc-score${mark}`} role="img" aria-label={said} style={{ ...box, minHeight: 30 }}>
            {pickedUp ? "X" : (value ?? "–")}
          </span>
        )}
        {/* The net for this hole, small, under the gross. Only where there is
            one to show, so a level card or an empty hole is not captioned with
            a second copy of the same number. "net 3" to a screen reader, so
            the two figures in one box are told apart. */}
        {net != null && (
          <span
            className="sc-net"
            role="img"
            aria-label={`net ${net}`}
            style={{
              display: "block",
              textAlign: "center",
              fontSize: 10,
              lineHeight: 1,
              marginTop: 1,
              color: "var(--color-neutral-400)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {net}
          </span>
        )}
        {dots}
      </td>
    );
  }

  /** What was typed, put on the card. */
  const take = (said: TypedScore, box: HTMLInputElement) => {
    // No score at all ("0", "99", a letter, a space) changes nothing and moves nowhere: the box goes back to what it held.
    if (said.kind === "nothing") return;
    // "X", picked up, where a card offers it. A score typed over an X, or the X deleted, takes the pick-up back.
    if (said.kind === "picked-up") {
      onPickUp?.(true);
      return;
    }
    if (pickedUp) onPickUp?.(false);
    onSet(said.kind === "score" ? said.strokes : null);
    if (said.kind === "score") moveOn(said.strokes, box);
  };

  return (
    <td style={{ padding: 2, position: "relative" }}>
      <input
        className={`input sc-score${mark}`}
        inputMode="numeric"
        aria-label={label}
        value={shown}
        data-score-cell
        // Entering a box says why its hole has the strokes it has, on the
        // card's working line (2026-10-24) — the dot is in this box.
        // And a tap holds the score ready to be typed over: the next figure replaces it.
        onFocus={(e) => {
          entry.open(e);
          onExplain?.();
        }}
        onClick={entry.open}
        aria-describedby={[onExplain && explained ? explainId : "", shotWords ? shotsId : ""].filter(Boolean).join(" ") || undefined}
        // Only what `onChange` is not told. The score it already holds, typed again, is that hole done too, and nothing is sent.
        onInput={(e) => {
          const said = entry.unheard(e);
          if (!said) return;
          if (said.kind === "score" && said.strokes === value && !pickedUp) moveOn(said.strokes, e.currentTarget);
          else take(said, e.currentTarget);
        }}
        onChange={(e) => take(entry.read(e), e.target)}
      />
      {shotWords && (
        <span id={shotsId} className="sr-only">
          {shotWords}
        </span>
      )}
      {dots}
    </td>
  );
}

const sum = (arr: Array<number | null | undefined>, from: number, to: number): number => {
  let total = 0;
  for (let i = from; i < to; i += 1) {
    const v = arr[i];
    if (typeof v === "number" && Number.isFinite(v)) total += v;
  }
  return total;
};

export function ScorecardTable({
  holes,
  pars,
  yards = [],
  strokeIndex = [],
  strokes,
  shotsPerHole = [],
  tee,
  playingHandicap,
  onSet,
  scoreLabel = "Score",
  brand,
  courseName = "",
  venueIsHome = false,
  pointsTable = null,
  pickedUp = [],
  onPickUp,
  roundOver = false,
  firstHole = 1,
  handicapParts = null,
  sync,
}: {
  /**
   * The holes picked up (`cardPickUps`), each shown as the "X" a paper card
   * carries: the figure recorded beside it is the handicap's, not a score.
   */
  pickedUp?: readonly boolean[];
  /** Picked up, typed as an "X" or taken back by typing over it. Absent where the round offers no pick-up. */
  onPickUp?: (hole: number, on: boolean) => void;
  /** The round is closed: a blank hole scores as `cardPoints` says (-3 on the Modified table). */
  roundOver?: boolean;
  /**
   * What `playingHandicap` was priced from — the round's parts
   * (`state.strokeHandicapPartsFor`) — so the net's working can say how the
   * playing handicap was reached. Null leaves the net's working at the strokes.
   */
  handicapParts?: HandicapParts | null;
  /**
   * Where each hole's score is, from the card's queue — the same marks the hole
   * strip carries, in the corner of each hole's number. Absent for a card that
   * keeps no queue (the console's, an approved one).
   */
  sync?: HoleSync[];
  /** The Stableford table this round is decided on, or null — see `cardPoints`. */
  pointsTable?: PointsTable | null;
  /** The course's number for the first hole on this card — 10 on a back nine (`firstHoleOf`). */
  firstHole?: number;
  holes: number;
  pars: number[];
  yards?: number[];
  strokeIndex?: number[];
  strokes: (number | null)[];
  /** The club's mark, for the head of the card. Omit for an unbranded one. */
  brand?: CardBrand | null;
  /** The course this card is for. A scorecard is the COURSE's card, so this
   *  leads the heading — see `cardHeading`. */
  courseName?: string;
  /** Whether that course is the club's own. Then the club's mark alone heads
   *  the card, because it really is their card rather than a claim. */
  venueIsHome?: boolean;
  /**
   * WHICH TEES THIS CARD WAS SCORED FROM.
   *
   * A scorecard that does not say is missing the one fact a marker checks
   * before anybody hits, and the one that explains the shots printed two rows
   * below it: the Course Handicap is Index x Slope/113 + (CR - Par), and the
   * slope belongs to the tee. Two players off different sets are owed
   * different strokes off the same index, which reads as an error on a card
   * that names no tee.
   *
   * `teeNamesForRound` has said so since it was written — "every card, the
   * printed one a group carries out and the one on screen at score entry" —
   * and had one caller, `/foursomes`. This is the rest of that sentence.
   *
   * Resolved by the caller, never here, and that is the whole point. The tee
   * is not the player's stored preference: it walks player, then FLIGHT, then
   * the round's, and which of those may win is the committee's tee policy. A
   * club championship running championship, seniors and ladies off three sets
   * expresses that on the FLIGHT, so a card that read the player's own record
   * would name the wrong tee for most of the field. `teeIdFor` is the one
   * reader of that chain; a second one here would eventually print one tee and
   * score another, which is worse than printing nothing.
   */
  tee?: { name: string; rated: boolean } | null;
  /** Handicap strokes per hole, from the server's allocation. */
  shotsPerHole?: number[];
  /** Shown beside the net total, so the number can be checked. */
  playingHandicap?: number;
  /** Provided when the card is being filled in rather than read. */
  onSet?: (hole: number, value: number | null) => void;
  scoreLabel?: string;
}) {
  /**
   * Whose name tops this card.
   *
   * One rule, in the domain, so the player's card on a phone and the
   * organizer's on the console cannot disagree about whose card it is.
   */
  const heading = cardHeading({
    courseName,
    clubName: brand?.name,
    clubSecondary: brand?.secondary,
    clubLogoUrl: brand?.logoUrl,
    venueIsHome,
  });

  const isEighteen = holes > 9;
  const front = Array.from({ length: Math.min(9, holes) }, (_, i) => i);
  const back = isEighteen ? Array.from({ length: holes - 9 }, (_, i) => i + 9) : [];

  // Par and strokes received over the holes actually PLAYED, so both mean
  // something through nine as well as eighteen — the same rule the board
  // totals by. One function (`cardFigures`), whose figures the net's working
  // is worded from, so the total and its "why" are one calculation.
  const { locale } = useFormatting();
  const cw = cardWorking({
    holes,
    pars,
    strokeIndex,
    strokes,
    shotsPerHole,
    playingHandicap,
    handicapParts,
    pointsTable,
    pickedUp,
    roundOver,
    firstHole,
    locale,
    courseName,
  });
  const fig = cw.figures;
  const { played, gross, parThru, received, net } = fig;
  /**
   * What these holes add up to, or nothing: a hole picked up has no score, so the nine it is on and the card have no total
   * (`cardGrossTotal`, as the board says it), and a card with no gross has no net.
   */
  const total = (from: number, to: number) =>
    cardGrossTotal({ strokes: strokes.slice(from, to), pickedUp: pickedUp.slice(from, to), holes: to - from })?.total ?? null;
  const holed = total(0, holes);
  const hasShots = shotsPerHole.some((n) => (n ?? 0) !== 0);

  /**
   * THE CARD'S WORKING LINE (2026-10-24): which figure's "why" is on show — a
   * hole (pressed, or entered to type), the net, or the points — and the
   * sentence for it, from `cardWorking`, the function the totals came from.
   */
  const whyId = useId();
  const [why, setWhy] = useState<{ kind: "hole"; i: number } | { kind: "net" } | { kind: "points" } | null>(null);
  const netWhy = holed === null ? null : cw.net;
  const pointsWhy = cw.pointsWhy;
  const whyText =
    why?.kind === "hole"
      ? cw.hole(why.i)
      : why?.kind === "net" && netWhy
        ? `${netWhy.says} (${netWhy.cite})`
        : why?.kind === "points" && pointsWhy
          ? `${pointsWhy.says} (${pointsWhy.cite})`
          : "";
  const explains = hasShots || !!pointsTable;
  /**
   * AND THE LINE IS WHERE IT CAN BE READ. It sits under the card, and a box
   * near the foot of a phone's screen puts it below the fold — Safari does
   * not scroll a focused box into view the way Chromium does, so on an iPhone
   * a tap on the 2nd hole left its sentence off the screen entirely (round
   * figures-explain-2, every-figure-explains-itself.spec on WebKit, viewport
   * ratio 0). `nearest` moves the page only as far as the line needs, which
   * keeps the box being typed in on screen above it; the line's
   * `scroll-margin-bottom` (design-system.css) keeps it clear of the tab bar.
   */
  const lineRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    const line = lineRef.current;
    if (!why || !line || !line.textContent) return;
    line.scrollIntoView({ block: "nearest" });
  }, [why]);
  const toggle = (next: NonNullable<typeof why>) =>
    setWhy((cur) => (cur && cur.kind === next.kind && (cur.kind !== "hole" || (next.kind === "hole" && cur.i === next.i)) && !onSet ? null : next));
  const hasYards = yards.some((y) => typeof y === "number" && y > 0);
  // Yards or metres — the course's own unit, from the nearest provider.
  const distance = useDistanceWords();
  const hasSi = strokeIndex.some((n) => typeof n === "number" && n > 0);

  /**
   * One hole, from the shared cell — see `ScoreCell` above.
   *
   * The shot a player receives is drawn as a dot in the box, and the net for
   * the hole under the gross — Ajay, 2026-09-24: "gross and net per hole,
   * dots inside the score box". The old separate Shots row is gone: the box
   * carries the dot, which is where a paper card marks it too. Net is shown
   * only on a read card (there is nothing to show while a gross is being
   * typed) and only where a shot makes it differ is unnecessary — a net card
   * shows it on every played hole so the column reads straight down.
   */
  const showNet = hasShots && !onSet;
  /** A hole's number, with where its score is in the corner when the card keeps a queue. */
  const holeHead = (i: number) =>
    sync ? (
      <th key={i} data-sync={sync[i] ?? "none"} style={{ position: "relative" }}>
        {holeNumber(i, firstHole)}
        <HoleSyncMark sync={sync[i] ?? "none"} />
        {sync[i] && sync[i] !== "none" && <span className="sr-only">{holeSyncSaid(sync[i])}</span>}
      </th>
    ) : (
      <th key={i}>{holeNumber(i, firstHole)}</th>
    );
  const cell = (i: number) => {
    const g = strokes[i];
    const netHole = showNet && typeof g === "number" && g > 0 && !pickedUp[i] ? g - (shotsPerHole[i] ?? 0) : null;
    return (
      <ScoreCell
        key={i}
        hole={i}
        value={strokes[i] ?? null}
        par={pars[i]}
        shots={shotsPerHole[i] ?? 0}
        net={netHole}
        firstHole={firstHole}
        onSet={onSet ? (v) => onSet(i, v) : undefined}
        pickedUp={pickedUp[i] === true}
        onPickUp={onSet && onPickUp ? (on) => onPickUp(i, on) : undefined}
        {...(explains
          ? {
              onExplain: () => toggle({ kind: "hole", i }),
              explained: why?.kind === "hole" && why.i === i,
              explainId: whyId,
            }
          : {})}
      />
    );
  };

  return (
    <div>
      {/* The club's own mark, at the top of the card, the way it is at the top
          of the paper one.

          The app already carries a club's logo and name — the sidebar, the play
          shell and the reports all render them — and the scorecard, the screen
          that most wants to look like the club's own, was the one place that
          did not. A card with somebody else's branding on it is a form; a card
          with the club's badge is their card.

          Optional, and absent by default, so every existing caller renders
          exactly what it rendered before. Absent rather than falling back to
          the TourneyHQ mark: an unbranded card should look like plain paper,
          not like it belongs to us. `OrgBrand` does fall back that way, which
          is right in a sidebar and wrong here, so this does not use it.

          `logoUrl` points at an arbitrary external host, so a plain <img> —
          the same reason and the same exemption OrgBrand carries. */}
      {heading && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "0 2px 10px",
            borderBottom: "1px solid var(--color-divider)",
            marginBottom: 10,
          }}
        >
          {/* The logo sits beside the CLUB name, wherever that ends up.
              When the course leads, a mark next to the course name reads as
              that course's mark, and it is the club's — so on somebody
              else's course it drops to the second line, with the club. */}
          {heading.logoUrl && !heading.leadIsCourse && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={heading.logoUrl}
              alt=""
              style={{ height: 28, width: "auto", maxWidth: 120, objectFit: "contain", flex: "none" }}
            />
          )}
          <span style={{ minWidth: 0 }}>
            <span
              style={{
                display: "block",
                fontFamily: "var(--font-heading)",
                fontSize: 15,
                fontWeight: 600,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {heading.primary}
            </span>
            {heading.secondary && (
              <span
                className="text-muted"
                style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5 }}
              >
                {heading.logoUrl && heading.leadIsCourse && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={heading.logoUrl}
                    alt=""
                    style={{ height: 14, width: "auto", maxWidth: 44, objectFit: "contain", flex: "none" }}
                  />
                )}
                {heading.secondary}
              </span>
            )}
          </span>
        </div>
      )}
      {/* OUTSIDE the branded heading block above, deliberately. That block
          only renders when there is a club mark or a course name to lead
          with, and a card with neither still has tees — a society's outing
          scored on a borrowed card is exactly the case where "which set?" is
          asked out loud. */}
      {tee?.name && (
        <div
          className="text-muted"
          style={{ fontSize: 11.5, margin: "0 0 8px", display: "flex", gap: 6, flexWrap: "wrap" }}
        >
          <span style={{ letterSpacing: "0.06em", textTransform: "uppercase", fontSize: 10.5 }}>Tees</span>
          <strong style={{ fontSize: 12.5, fontWeight: 600 }}>{tee.name}</strong>
          {/* Said on the card rather than left to be inferred from a handicap
              that looks ordinary. `courseHandicap` returns the index unchanged
              when a tee carries no rating, and its own comment calls that
              "better to keep working and let the UI say the number is
              unrated" — this is the UI keeping that half of the bargain. */}
          {!tee.rated && <span>· unrated, so shots are the index as it stands</span>}
        </div>
      )}
      <div className="sc-wrap">
        <table className={isEighteen ? "sc sc-eighteen" : "sc"} style={isEighteen ? undefined : { minWidth: 560 }}>
          <thead>
            <tr>
              <th>Hole</th>
              {front.map((i) => holeHead(i))}
              {isEighteen && <th className="sc-tot">Out</th>}
              {back.map((i) => holeHead(i))}
              {isEighteen && <th className="sc-tot">In</th>}
              <th className="sc-tot">Tot</th>
            </tr>
          </thead>
          <tbody>
            {hasYards && (
              <tr className="sc-ref">
                <td>{distance.row}</td>
                {front.map((i) => (<td key={i}>{yards[i] || "-"}</td>))}
                {isEighteen && <td className="sc-tot">{sum(yards, 0, 9)}</td>}
                {back.map((i) => (<td key={i}>{yards[i] || "-"}</td>))}
                {isEighteen && <td className="sc-tot">{sum(yards, 9, holes)}</td>}
                <td className="sc-tot">{sum(yards, 0, holes)}</td>
              </tr>
            )}
            <tr className="sc-ref sc-par">
              <td>Par</td>
              {front.map((i) => (<td key={i}>{pars[i] ?? "-"}</td>))}
              {isEighteen && <td className="sc-tot">{sum(pars, 0, 9)}</td>}
              {back.map((i) => (<td key={i}>{pars[i] ?? "-"}</td>))}
              {isEighteen && <td className="sc-tot">{sum(pars, 9, holes)}</td>}
              <td className="sc-tot">{sum(pars, 0, holes)}</td>
            </tr>
            {hasSi && (
              <tr className="sc-ref">
                <td>S.I.</td>
                {front.map((i) => (<td key={i}>{strokeIndex[i] ?? "-"}</td>))}
                {isEighteen && <td className="sc-tot" />}
                {back.map((i) => (<td key={i}>{strokeIndex[i] ?? "-"}</td>))}
                {isEighteen && <td className="sc-tot" />}
                <td className="sc-tot" />
              </tr>
            )}
            <tr>
              <td>{scoreLabel}</td>
              {front.map((i) => cell(i))}
              {isEighteen && <td className="sc-tot">{total(0, 9) ?? "—"}</td>}
              {back.map((i) => cell(i))}
              {isEighteen && <td className="sc-tot">{total(9, holes) ?? "—"}</td>}
              <td className="sc-tot">{holed ?? "—"}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* The totals, spelled out. Gross and net together, because a card that
          shows one of them makes the player work the other out. */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 18,
          marginTop: 10,
          fontSize: 13,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <Total label="Holes in" value={`${played} of ${holes}`} />
        <Total label="Gross" value={holed === null ? "—" : String(holed)} />
        {/* A points round is decided on its points, so they take to-par's place. */}
        {pars.length > 0 && pointsTable && (
          <Total
            label="Points"
            // No figure where the card has no stroke index for the strokes to fall by (`cardPoints` null): the dash, and why.
            value={played && cw.points !== null ? String(cw.points) : "—"}
            {...(pointsWhy
              ? { onExplain: () => toggle({ kind: "points" }), explained: why?.kind === "points", explainId: whyId }
              : {})}
          />
        )}
        {pars.length > 0 && !pointsTable && (
          <Total label="To par" value={played ? toParText(gross - parThru) : "—"} />
        )}
        {hasShots && (
          <Total
            label="Net"
            value={holed !== null && fig.netKnown ? String(net) : "—"}
            hint={
              playingHandicap != null && fig.netKnown && holed !== null
                ? `${holed} gross less ${Math.round(received)} of a ${playingHandicap} playing handicap`
                : undefined
            }
            {...(netWhy
              ? { onExplain: () => toggle({ kind: "net" }), explained: why?.kind === "net", explainId: whyId }
              : {})}
          />
        )}
      </div>
      {/* THE WORKING LINE — one sentence, for the figure last pressed or the
          box being typed in, with the Rule it follows. Polite, so a screen
          reader hears it after the box it belongs to. Empty until asked. */}
      {explains && (
        <p
          ref={lineRef}
          id={whyId}
          role="status"
          aria-live="polite"
          className="why-says"
          data-working-line
          style={{ margin: whyText ? "8px 0 0" : 0, color: "var(--color-text)" }}
        >
          {whyText}
        </p>
      )}
    </div>
  );
}

function Total({
  label,
  value,
  hint,
  onExplain,
  explained = false,
  explainId,
}: {
  label: string;
  value: string;
  hint?: string;
  /** Pressing the figure puts its working on the card's working line. */
  onExplain?: () => void;
  explained?: boolean;
  explainId?: string;
}) {
  const figure = <strong style={{ fontSize: 15 }}>{value}</strong>;
  return (
    <span title={hint}>
      <span className="text-muted" style={{ fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase" }}>
        {label}{" "}
      </span>
      {onExplain ? (
        <button
          type="button"
          className="why-figure touch-target"
          aria-label={`${label} ${value} — how it was worked out`}
          aria-expanded={explained}
          aria-controls={explainId}
          onClick={onExplain}
          style={{ background: "transparent", border: 0, padding: "0 2px", color: "inherit", font: "inherit", cursor: "pointer" }}
        >
          {figure}
        </button>
      ) : (
        figure
      )}
    </span>
  );
}
