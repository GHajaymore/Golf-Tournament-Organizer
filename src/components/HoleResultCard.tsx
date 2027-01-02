"use client";
import { useEffect, useRef, useState } from "react";
import { useDistanceWords } from "./DistanceUnitProvider";
import { Icon } from "./Icon";
import { usePageIsLive } from "./usePageIsLive";
import { ADVANCE_MS, useAdvanceSettle } from "./useAdvanceSettle";
import { TapNotTaken } from "./TapNotTaken";

/** A second press of the same answer this soon is a double-tap, not a decision to clear. */
const DOUBLE_TAP_MS = 400;
import { holeNumber } from "@/lib/domain/hole-number";
import { holeAfter, nextHoleToPlay, playOrder } from "@/lib/domain/next-hole";
import type { HoleResult } from "@/lib/domain/types";
import type { HoleSync } from "@/lib/domain/pending-card";
import { HoleSyncMark, HoleSyncWords, holeSyncSaid } from "./HoleSync";
import { keepsItsRoom } from "@/lib/keeps-its-room";

/**
 * ONE HOLE OF A MATCH, WON OR HALVED — a casual gross match's card
 * (2026-10-07).
 *
 * A gross match between friends is written down the way match play is
 * played: who won the hole, not how many strokes it took. That stays. What
 * did not fit the round's one screen was the SHAPE: the organizer's
 * eighteen-column grid, 900px wide, with three 32px pickers a hole — on a
 * 393px phone it scrolled sideways and opened on a legend and a "Voice
 * entry" bar. Every other casual format opens on the hole being played.
 *
 * So this is that, for a hole result: the hole, three thumb-sized answers
 * named for the players, and the next hole once one is pressed — one tap
 * decides a hole, as one tap on the solo pad decides a score. Tapping the
 * pressed answer again takes it back, the same rule as the grid.
 *
 * NO MICROPHONE (Ajay, 2026-11-09). A hole is one tap here, and a tap cannot
 * be misheard; the spoken-name reader it had is gone (see match.ts, and
 * `match-play-is-tapped-not-dictated.test.ts`).
 *
 * The grid is still one tap away ("See the full card"): it is how a card is
 * read ACROSS, which a hole at a time cannot do.
 */
export function HoleResultCard({
  holes,
  aName,
  bName,
  aLabel,
  bLabel,
  pars,
  yards,
  strokeIndex,
  firstHole = 1,
  startHole = 1,
  shotsOn,
  noteFor,
  marks,
  shownStrokeIndex,
  seenOn,
  onPick,
  sync,
  refusal = "",
  readOnly = false,
}: {
  /** The holes can be looked at and none changed: a copy for another pair is still on its way (`DrawnAgainNote` says so above). */
  readOnly?: boolean;
  /**
   * Where each hole's result is — "On your phone", "Sent", "Not sent" — from
   * the card's queue (`usePendingCard().holes`). Absent on the console.
   */
  sync?: HoleSync[];
  /** The server's own words for a refusal, said at the hole. */
  refusal?: string;
  /** The club card's stroke index to PRINT, where `strokeIndex` is re-ranked for a nine. */
  shownStrokeIndex?: number[];
  /**
   * Mark each played hole on the strip with the winner's initials, A's and B's
   * (`sideMarks`), and ½ for a half — on the match card (`MatchKeeper`). It
   * was W / L, won and lost from the holder's side, which only meant anything
   * while the card turned round to face whoever held it; it no longer does.
   */
  marks?: [string, string];
  /**
   * A line under the hole's par, for what two rows of dots cannot say — a
   * four-ball's shots, player by player ("Shots here: Ann, Cat"). Empty for
   * none.
   */
  noteFor?: (hole: number) => string;
  /**
   * The handicap shots each side receives on a hole, in a net match — the
   * same dots the stroke card puts beside a name, so a scorer deciding who
   * won the hole knows who was getting one.
   */
  shotsOn?: (hole: number) => { a: number; b: number };
  holes: HoleResult[];
  /** Full names, for what a screen reader says. */
  aName: string;
  bName: string;
  /** What the buttons say: first names, widened where they clash. */
  aLabel: string;
  bLabel: string;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  firstHole?: number;
  /** The POSITION on this card the group went off (the tee sheet's), 1 for the first tee: it opens there and wraps. */
  startHole?: number;
  /**
   * What this person had SEEN on the hole, where somebody else's answer has only just been drawn there. Null: they have seen what it shows.
   * Each answer sets and takes off, so what a press means is read from that, once, and handed on with it (`seen`).
   */
  seenOn: (hole: number) => { value: HoleResult } | null;
  /** Press an answer; pressing the one already pressed clears it. */
  onPick: (hole: number, value: "A" | "B" | "H", seen: { value: HoleResult } | null) => void;
}) {
  const distance = useDistanceWords();
  // An answer pressed before the page is live goes nowhere — see the hook.
  const live = usePageIsLive() && !readOnly;
  const count = holes.length || 18;
  // Open on the first hole with no result, in the order this group plays them; the last they play once every one has one.
  const [hole, setHole] = useState(() => {
    const next = nextHoleToPlay(Array.from({ length: count }, (_, i) => (holes[i] == null ? null : 1)), startHole);
    return (next ?? playOrder(count, startHole)[count - 1]) - 1;
  });
  /**
   * ONE PENDING ADVANCE, AND A DOUBLE-TAP IS NOT A CLEAR (2026-10-09) — the
   * same two faults `HoleByHoleCard` had. The advance was a bare 160ms timer
   * nothing cancelled, so a tap on the strip inside it was undone; and a second
   * press of the same answer within it cleared the hole and then moved on past
   * it, blank, with nothing said. Pressing again still clears — that is how a
   * hole is cleared here — but not inside the double-tap window, and a clear
   * keeps the player on the hole they are fixing.
   */
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPress = useRef<{ hole: number; at: number } | null>(null);
  const cancelAdvance = () => {
    if (advance.current) clearTimeout(advance.current);
    advance.current = null;
  };
  useEffect(() => cancelAdvance, []);
  // B117: a press in the first 400ms of the new hole is the second half of a double-tap.
  const settle = useAdvanceSettle();
  const go = (i: number) => {
    cancelAdvance();
    settle.clear(); // a deliberate move ends the window
    setHole(Math.max(0, Math.min(count - 1, i)));
  };
  const value = holes[hole] ?? null;

  const press = (v: "A" | "B" | "H") => {
    if (settle.refused()) return;
    const seen = seenOn(hole);
    const clearing = (seen ? seen.value : value) === v;
    const now = Date.now();
    const doubled = clearing && lastPress.current?.hole === hole && now - lastPress.current.at < DOUBLE_TAP_MS;
    if (doubled) return;
    lastPress.current = { hole, at: now };
    onPick(hole, v, seen);
    // On to the next hole once this one has an answer — never on a clear,
    // which is somebody fixing the hole in front of them.
    cancelAdvance();
    const after = holeAfter(hole + 1, count, startHole);
    if (!clearing && after !== null) {
      const from = hole;
      settle.stamp();
      advance.current = setTimeout(() => {
        advance.current = null;
        settle.markAdvanced();
        setHole((h) => (h === from ? after - 1 : h));
      }, ADVANCE_MS);
    }
  };

  // The strip keeps the current hole in view, as on the stroke card.
  const stripRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const chip = strip?.children[hole] as HTMLElement | undefined;
    if (!strip || !chip) return;
    strip.scrollLeft = Math.max(0, chip.offsetLeft - strip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2);
  }, [hole]);

  const tint = (h: HoleResult) =>
    h === "A"
      ? "color-mix(in srgb, var(--color-accent) 30%, transparent)"
      : h === "B"
        ? "color-mix(in srgb, var(--color-accent-2) 30%, transparent)"
        : h === "H"
          ? // Neutral: a half belongs to nobody, and an accent wash read as
            // the first player's colour on the dark ground.
            "color-mix(in srgb, var(--color-text) 14%, transparent)"
          : "transparent";
  const said = (h: HoleResult) => (h === "A" ? `won by ${aName}` : h === "B" ? `won by ${bName}` : h === "H" ? "halved" : "not played");

  const n = holeNumber(hole, firstHole);
  const shots = shotsOn?.(hole) ?? { a: 0, b: 0 };
  /** The most shots a side is given on any hole: room for them on every hole, so no answer grows a line. */
  const most = (side: "a" | "b") => Math.max(...holes.map((_, h) => shotsOn?.(h)[side] ?? 0));
  const gets = (k: number) => (k > 0 ? `, who gets ${k === 1 ? "a shot" : `${k} shots`}` : "");
  const answers: Array<{ v: "A" | "H" | "B"; label: string; dots: number; most: number; cls: string; aria: string }> = [
    { v: "A", label: aLabel, dots: shots.a, most: most("a"), cls: "is-a", aria: `Hole ${n} to ${aName}${gets(shots.a)}` },
    { v: "H", label: "Halved", dots: 0, most: 0, cls: "is-h", aria: `Hole ${n} halved` },
    { v: "B", label: bLabel, dots: shots.b, most: most("b"), cls: "is-b", aria: `Hole ${n} to ${bName}${gets(shots.b)}` },
  ];

  return (
    <div>
      <div ref={stripRef} style={{ display: "flex", gap: 4, marginBottom: 10, overflowX: "auto", paddingBottom: 2 }}>
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            className="hole-nav-btn"
            onClick={() => go(i)}
            aria-label={`Hole ${holeNumber(i, firstHole)}, ${said(holes[i] ?? null)}${holeSyncSaid(sync?.[i])}`}
            aria-current={i === hole ? "true" : undefined}
            data-sync={sync?.[i]}
            style={{
              position: "relative",
              flex: "1 0 auto",
              minWidth: 36,
              height: 40,
              fontSize: 15,
              fontVariantNumeric: "tabular-nums",
              fontWeight: i === hole ? 700 : 500,
              cursor: "pointer",
              borderRadius: 6,
              border: i === hole ? "2px solid var(--color-accent)" : "1px solid var(--color-divider)",
              background: tint(holes[i] ?? null),
              color: "var(--color-text)",
              ...(marks ? { height: 48, minWidth: 40, display: "flex", flexDirection: "column" as const, alignItems: "center", justifyContent: "center", lineHeight: 1.1 } : {}),
            }}
          >
            {holeNumber(i, firstHole)}
            {/* Letters as well as a colour — whose hole it was — so the strip
                reads in sunlight and without knowing which tint is which (the
                cup's UI review, 2026-10-17). */}
            {marks && holes[i] && (
              <span aria-hidden="true" style={{ fontSize: 13, fontWeight: 700 }}>
                {holes[i] === "A" ? marks[0] : holes[i] === "B" ? marks[1] : "½"}
              </span>
            )}
            {sync && <HoleSyncMark sync={sync[i] ?? "none"} />}
          </button>
        ))}
      </div>

      <TapNotTaken show={settle.flash} who={`Hole ${n}`} place="below" />
      <div className="card elev-sm" style={{ padding: "14px 14px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: "var(--color-neutral-400)" }}>
              Hole
            </div>
            <div style={{ fontFamily: "var(--font-heading)", fontSize: 42, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{n}</div>
          </div>
          <div style={{ textAlign: "right", fontSize: 15, lineHeight: 1.45, color: "var(--color-neutral-400)" }}>
            <div>
              Par <strong style={{ color: "var(--color-text)", fontSize: 20 }}>{pars[hole] ?? "—"}</strong>
            </div>
            <div style={{ fontVariantNumeric: "tabular-nums" }}>
              {[
                (yards[hole] ?? 0) > 0 ? `${yards[hole]} ${distance.short}` : "",
                (shownStrokeIndex?.[hole] ?? strokeIndex[hole]) != null ? `S.I. ${shownStrokeIndex?.[hole] ?? strokeIndex[hole]}` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
        </div>

        {noteFor && (
          <div className="keeps-room" style={{ marginTop: 10, fontSize: 15, fontWeight: 600 }}>
            <p style={{ margin: 0 }}>{noteFor(hole)}</p>
            {holes.map((_, h) => <span key={h} aria-hidden="true" data-room={noteFor(h)} />)}
          </div>
        )}

        <div className="sc-pick sc-pick-row" role="group" aria-label={`Who won hole ${n}`} style={{ marginTop: 12 }}>
          {answers.map((a) => (
            <button
              key={a.v}
              type="button"
              className={a.cls}
              // What this answer records, as stored: A, H or B in draw order.
              data-result={a.v}
              aria-pressed={value === a.v}
              aria-label={a.aria}
              disabled={!live}
              aria-disabled={settle.holding ? "true" : undefined}
              onClick={() => press(a.v)}
            >
              {a.label}
              {marks && a.most > 0 ? (
                <span aria-hidden="true" className="keeps-room" style={{ display: "inline-grid", marginLeft: 4, fontWeight: 700 }}>
                  <span data-room={"•".repeat(a.most)} />
                  <span>{"•".repeat(a.dots)}</span>
                </span>
              ) : a.dots > 0 && (
                <span aria-hidden="true" style={{ marginLeft: 4, fontWeight: 700 }}>
                  {"•".repeat(a.dots)}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* A named group of two: a screen reader hears what Previous and Next step through, and the
          console sweep (`e2e/console-sweep.ts`, rule 2) knows a pager at the end of its run by this shape. */}
      <div role="group" aria-label="Holes" style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-secondary" onClick={() => go(hole - 1)} disabled={hole === 0} style={{ flex: 1, minHeight: 46 }}>
          <Icon name="caret-left" /> Previous
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => go(hole + 1)} disabled={hole === count - 1} style={{ flex: 1, minHeight: 46 }}>
          Next <Icon name="caret-right" />
        </button>
      </div>
      {/* Where this hole's result is, in words: under every press, because it comes, grows and goes. */}
      {sync && <div ref={keepsItsRoom()} style={{ display: "flow-root" }}><HoleSyncWords sync={sync[hole]} refusal={refusal} /></div>}
    </div>
  );
}
