import Link from "@/components/RoomLink";
import type { ComponentProps, ReactNode } from "react";
import { RoundPicker, type PickableRound } from "@/components/RoundPicker";
import { consoleUrl, type ConsoleMode } from "@/lib/console-url";
import { DRAW_SECTION_TITLES, type DrawSectionKey } from "@/lib/domain/draw-sections";
import type { FindPlayer, FindRound } from "@/lib/domain/find-a-player";
import { FindAPlayer } from "./FindAPlayer";
import { TeeTimesRoom } from "./TeeTimesRoom";
import { SectionFold } from "@/components/setup/SectionFold";

/**
 * TEE TIMES & DRAW, the redesigned screen for a stroke or Stableford round (R9a; step 3 §2.2).
 *
 * One card and one Dock (`TeeTimesRoom`). Top to bottom, the TD's order of work: the round, what its sheet
 * says, Find a player, then the sections `drawSections` chose. It COMPUTES NOTHING: the page hands it the
 * machine's answers and the section bodies, which are the components the tee sheet already draws. Shown only while the redesign switch is on for `teeTimes`.
 *
 * Colours are `--color-*` tokens; every flex child has `min-width: 0`.
 */
export interface DrawNeedLine {
  key: string;
  text: string;
  /** A section's anchor on this screen, or the Rounds screen where the need is put right. */
  href: string;
}

export interface TeeTimesScreenProps {
  roundLabel: string;
  /** The band's word for the saved sheet, and the same in a sentence. */
  state: string;
  says: string;
  /** The event's next press, for the Dock (`TeeTimesRoom`). */
  next: ComponentProps<typeof TeeTimesRoom>["next"];
  /** One tab per playing round; each label carries the round's chip. */
  tabs: PickableRound[];
  activeStageId: string;
  /** Null for anybody who is not staff. */
  find: { players: readonly FindPlayer[]; rounds: readonly FindRound[]; nextUnplayedId: string | null } | null;
  needs: readonly DrawNeedLine[];
  /** The sections to draw, in order (`drawSections`). */
  keys: readonly DrawSectionKey[];
  needsYou: DrawSectionKey | null;
  sections: Partial<Record<DrawSectionKey, { state: string; node: ReactNode; open?: boolean }>>;
  /** While the screen is only previewed (`?stepper=1`), its links keep the preview on; null once it is on for everybody. */
  previewMode: ConsoleMode | null;
  /** Drawn above the sections: the members ask on an empty field. */
  above?: ReactNode;
  /** The room's hint line and its "How this works" link, directly under the title (UX-2); nothing is drawn without it. */
  hint?: ReactNode;
}

/** Open on a phone: the section marked Needs you, and the sheet itself (the draw). */
const SHEET: DrawSectionKey = "draw";

export function TeeTimesScreen({ roundLabel, state, says, next, tabs, activeStageId, find, needs, keys, needsYou, sections, previewMode, above, hint }: TeeTimesScreenProps) {
  const to = (href: string) => (previewMode && !href.startsWith("#") ? consoleUrl(href, previewMode) : href);
  const carry = previewMode ? consoleUrl("/", previewMode).split("?")[1] : undefined;
  return (
    <TeeTimesRoom round={roundLabel} state={state} next={next}>
      <div className="t-head-line">
        {hint}
        {tabs.length > 1 && <RoundPicker rounds={tabs} activeStageId={activeStageId} carry={carry} label="Round" style={{ minHeight: 48, minWidth: 0, maxWidth: "100%" }} />}
        <p>{says}</p>
        {needs.map((n) => (
          <p key={n.key} data-this-round-needs="">
            <Link href={to(n.href)} style={{ display: "inline-block", minHeight: 48 }}>
              {n.text}
            </Link>
          </p>
        ))}
        {find && <FindAPlayer players={find.players} rounds={find.rounds} nextUnplayedId={find.nextUnplayedId} previewMode={previewMode} />}
      </div>

      {above}

      {keys.map((k) => {
        const s = sections[k];
        if (!s) return null;
        return (
          <SectionFold key={k} id={k} title={DRAW_SECTION_TITLES[k]} state={s.state} needsYou={needsYou === k} openOnPhone={needsYou === k || k === SHEET || !!s.open}>
            {s.node}
          </SectionFold>
        );
      })}
    </TeeTimesRoom>
  );
}
