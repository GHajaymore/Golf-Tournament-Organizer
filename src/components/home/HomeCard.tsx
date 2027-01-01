import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { CardFacts } from "@/components/card/CardFacts";
import { CardTotals } from "@/components/card/CardTotals";
import { ClubBand } from "@/components/card/ClubBand";
import { RuledCard } from "@/components/card/RuledCard";
import { CardLook } from "@/components/CardLook";
import { PHASE_WORDS, type EventNext } from "@/lib/domain/event-next";
import { homeTitle, homeTotals, type HomeFact } from "@/lib/domain/home-card";
import { HOME_CSS } from "./home-sheet";

/**
 * HOME IS ONE CARD (K7, the Home design of 27 Dec 2026). This is its frame: the band (A), the facts (B), the totals (C) and the
 * foot (F). The job (D), what else waits (E), More and the Dock are handed in by the pieces that build them, and the aside (H)
 * stands beside the card where Home's own room is wide enough.
 *
 * IT WORKS NOTHING OUT. The phase word, the count, the lit cell and the lock line are `eventNext`'s, read through `home-card.ts`;
 * the facts are handed in already written. A room card cannot be this: a room is a list of rows with one open, and Home has no row
 * to edit. It wears the same look by the same wrapper (`CardLook`).
 *
 * DRAWN ON THE SERVER, with its sheet in a `style` of its own (`home-sheet.ts`), so while `home` is "building" today's Home is
 * sent neither. It has no control of its own: a member who opens Home reads the same band, facts and totals.
 *
 * THE LOCK LINE IS THE STAFF'S (`staff`, required, so no caller can forget to say who reads it). "Fixed: everything · Reopen to
 * change" tells an organizer what a press would do; a member has no such press and never read the line on today's Home, where it
 * is in the status card only the staff are drawn.
 */
export function HomeCard({
  club,
  name,
  next,
  facts,
  staff,
  archived = false,
  season = null,
  more = null,
  dock = null,
  aside = null,
  children = null,
}: {
  /** The small caps over the title: the club, then the course (`homeKicker`). */
  club: string;
  /** The event's name; the title adds where it is. */
  name: string;
  next: EventNext;
  /** Four cells (`homeFacts`). */
  facts: readonly HomeFact[];
  /** Somebody who runs the event reads this card. A member is not told what is fixed and how to change it. */
  staff: boolean;
  /** The event is archived: the chip says so, in the archive's own word. */
  archived?: boolean;
  /** "Counts for <Season>." with its link, as today's Home says it; null where there is nothing to say. */
  season?: ReactNode;
  /** More: End early, Reopen results, a committee correction. */
  more?: ReactNode;
  /** The one place for a filled button (`Dock`). A prop and not a child, so Home has one by its shape. */
  dock?: ReactNode;
  /** Share with players, Your other events, Setting up your club (`HomeAside`). */
  aside?: ReactNode;
  /** The job, and what else waits. */
  children?: ReactNode;
}) {
  // The light is beside the word "Live" and never instead of it; a suspended day has none.
  const live = !archived && next.phaseWord === PHASE_WORDS.live;
  const lockLine = staff ? next.lockLine : "";
  const foot = lockLine !== "" || season !== null || more !== null;
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: HOME_CSS }} />
      <CardLook className="h-room">
        <div className="h-cols" data-home-card="">
          <div className="h-home">
            <RuledCard className={dock ? "r-docked" : ""}>
              <ClubBand
                club={club}
                title={homeTitle(name, next)}
                right={
                  <span className="h-chip" data-home-phase={next.phase}>
                    {live && <i className="h-light" aria-hidden="true" />}
                    {archived ? "Archived" : next.phaseWord}
                  </span>
                }
              />
              <CardFacts
                facts={facts.map((f) => ({
                  label: f.label,
                  value: f.known ? (
                    f.value
                  ) : (
                    <span className="h-none">
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">Not set yet</span>
                    </span>
                  ),
                }))}
              />
              <CardTotals groups={homeTotals(next)} />
              {children !== null && <div className="h-body">{children}</div>}
              {foot && (
                <div className="h-foot" data-home-foot="">
                  {lockLine !== "" && (
                    <p className="h-lock" data-home-lock="">
                      <Icon name="lock" />
                      <span>{lockLine}</span>
                    </p>
                  )}
                  {season !== null && <p data-counts-for="">{season}</p>}
                  {more}
                </div>
              )}
            </RuledCard>
            {dock}
          </div>
          {aside}
        </div>
      </CardLook>
    </>
  );
}
