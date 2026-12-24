"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import { PanelLoading, orNeedsSignal } from "./LazyPanel";
import { Icon } from "./Icon";
import type { ClearSide, ClearTeamMatch } from "@/lib/domain/clear-scores";

// Behind a press, and it writes to the server: not part of the screen's first load. See LazyPanel.tsx.
const ClearScores = dynamic(() => orNeedsSignal(() => import("./ClearScores").then((m) => m.ClearScores)), {
  ssr: false,
  loading: () => <PanelLoading />,
});

/**
 * "Clear scores" on a TEAM round's entry screen (N4, 11 Dec 2026) — the same panel the individual screen opens.
 *
 * A team round has its own Score entry screen, and it had no Clear scores at all: a scramble or best-ball round
 * entered wrongly (the wrong round, a file imported twice, a test run) could not be cleared from the app, and the
 * action behind it left every side card behind anyway. ORGANIZER ONLY, as `clearRoundScores` is; the page decides
 * that, and the action refuses anybody else.
 *
 * It clears the scores the page was OPENED with (`opened`), as the cards beside it do show (19 Dec 2026; the reason is in
 * `EntryModes`). The page gives the two one key, so they open together.
 */
export function TeamClearScores(props: {
  stageId: string;
  roundLabel: string;
  players: Array<{ id: string; name: string }>;
  /** What the press names as the scores it was shown over (`ClearScores`): read once, as this opens. */
  scoresShown: readonly string[];
  locked: boolean;
  sideCards: number;
  playerCards: number;
  playoffs: number;
  committeeDecisions: number;
  payments: number;
  sides: ClearSide[];
  matches: ClearTeamMatch[];
  inSides: boolean;
  resultsUnder: readonly (readonly string[])[];
}) {
  const [open, setOpen] = useState(false);
  const [opened] = useState(props.scoresShown);
  return (
    <div style={{ marginBottom: 16 }}>
      {!open && (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ fontSize: 13, padding: "3px 9px" }}
          onClick={() => setOpen(true)}
          title="Remove this round's scores without touching the draw"
        >
          <Icon name="eraser" /> Clear scores
        </button>
      )}
      {open && <ClearScores key={props.stageId} {...props} scoresShown={opened} onClose={() => setOpen(false)} />}
    </div>
  );
}
