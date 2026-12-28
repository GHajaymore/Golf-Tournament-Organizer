"use client";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import { Customise } from "@/components/room/Customise";
import { ENTRIES_CUSTOMISE_HOLDS, ENTRIES_CUSTOMISE_OPENED, linkStandsAbove } from "@/lib/domain/entries-terms";
import { customiseTitle } from "@/lib/domain/event-rows";
import type { EntriesOpen } from "@/lib/registration";
import type { TournamentSettings } from "@/lib/tournament-settings";
import { EntriesHowInCard } from "./EntriesHowInCard";
import { InvitePlayers } from "./InvitePlayers";
import { PublicLink, PublicLinkLine, useSignUpUrl } from "./PublicLink";
import "./entries-terms.css";

/**
 * CUSTOMISE ON THE ENTRIES ROOM (S3 of K7, piece E5; the design of 27 Dec 2026, sections 2 D and 5): everything a standard event does
 * not need to ask about getting people in. Closed on arrival: how players get in (`EntriesHowInCard`, as it is), the public link
 * with its poster, the guests' switch and the mobile switch, and Invite players. Each piece saves itself as it does today, so the
 * fold holds no line of the room and the Dock has nothing of theirs.
 *
 * THE LINK'S PLACE: with nobody in and entries open, the link's line is drawn ABOVE the fold, so the walk that copies it from the
 * page gains no press. It is on the page once: inside, the link's part then starts at what else it holds.
 */
export interface EntriesCustomiseProps {
  /** The room's one answer to "are entries open" (`useEntriesLine().entries`). */
  entries: EntriesOpen;
  /** Nobody is confirmed, waiting or pending. */
  nobodyIn: boolean;
  event: {
    name: string;
    dates: string;
    course: string;
    city: string;
    organizationName: string;
    registrationToken: string | null;
    guestEntryOpen: boolean;
    requirePhone: boolean;
    inviteMessage: string;
    /** The closing day in words; "" for none. */
    closeWords: string;
    startOn: string;
    regDeadline: string;
  };
  /** How players sign in and the weekly sign-up, where Entries is their home (`howInHome`); null where the Event card draws them. */
  howIn: { settings: TournamentSettings; strandedCount: number; askedWeekly: boolean } | null;
  isAdmin: boolean;
  /** The setup lock. */
  locked: boolean;
  archived: boolean;
}

/** No line of the room is inside: each piece keeps its own save. */
const NO_ROWS: readonly string[] = [];

export function EntriesCustomise({ entries, nobodyIn, event, howIn, isAdmin, locked, archived }: EntriesCustomiseProps) {
  const register = useGolfRegister();
  const url = useSignUpUrl(event.registrationToken);
  const above = linkStandsAbove({ nobodyIn, entries, link: url });
  return (
    <>
      {above && (
        <div className="e-above">
          <PublicLinkLine url={url} />
        </div>
      )}
      <Customise title={customiseTitle(register)} holds={ENTRIES_CUSTOMISE_HOLDS} opened={ENTRIES_CUSTOMISE_OPENED} changed={0} rows={NO_ROWS}>
        <div className="e-inside">
          {howIn && <EntriesHowInCard settings={howIn.settings} strandedCount={howIn.strandedCount} askedWeekly={howIn.askedWeekly} canEdit={isAdmin && !archived} />}
          <PublicLink url={url} entries={entries} lineAbove={above} event={event} isAdmin={isAdmin} locked={locked || archived} archived={archived} />
          <InvitePlayers url={url} event={event} archived={archived} />
        </div>
      </Customise>
    </>
  );
}
