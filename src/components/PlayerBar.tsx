import Link from "@/components/RoomLink";
import type { ReactNode } from "react";
import type { Switcher } from "@/lib/domain/tournament-switcher";
import { BackLink } from "./BackLink";
import { Icon } from "./Icon";
import { Logo, LOGO_SIZE, markSizeFor } from "./Logo";
import { clubLeads, type Brand } from "./OrgBrand";
import { SwitcherChoices } from "./TournamentSwitcher";

/**
 * THE ONE BAR OF THE PLAYER'S NEW FRAME (page 83, build A), drawn by the layout only while the frame's switch shows it. It takes the
 * place of today's header AND the strip under it: the mark (or Back, one level down), the event every tab is showing, Messages.
 *
 * THE NAME OPENS, with no script, as the strip does: a `<details>`. Inside, in this order: the other events, the organizer's side
 * (staff only: the layout hands its words or nothing), and LAST the way out, which the layout hands as `children` (Sign out, or a
 * guest's "Forget me on this phone"). So the caret is always drawn. Drawn on the server; its looks are `player-frame-sheet.ts`.
 */
export function PlayerBar({ switcher, name, brand, staffSide, messages, children }: { switcher: Switcher; name: string; brand?: Brand | null; staffSide: string | null; messages: ReactNode; children: ReactNode }) {
  const { current, others } = switcher;
  const state = current?.awaiting ? "Awaiting approval" : current?.waiting ? "Waiting list" : current?.watching ? "Watching · read-only" : "";
  return (
    <header className="no-print pf-bar">
      <span className="pf-mark">
        <BackLink />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {brand && clubLeads(brand) ? <img src={brand.logoUrl} alt="" /> : <Logo size={markSizeFor(LOGO_SIZE.md)} />}
      </span>
      <nav aria-label="Tournament">
        <details key={current?.eventId ?? "none"}>
          <summary>
            <span className="pf-name">
              <strong>{current?.name ?? (name || "Choose a tournament")}</strong>
              {state && <small>{state}</small>}
            </span>
            <Icon name="caret-down" />
          </summary>
          <div className="pf-menu">
            {others.length > 0 && <p>Your other events</p>}
            <SwitcherChoices others={others} />
            {staffSide && (
              <Link href="/dashboard" className="btn btn-secondary">
                <Icon name="gear" /> {staffSide}
              </Link>
            )}
            <div className="pf-leave">{children}</div>
          </div>
        </details>
      </nav>
      {messages}
    </header>
  );
}
