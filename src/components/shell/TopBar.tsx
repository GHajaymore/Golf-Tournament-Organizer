"use client";
import Link from "@/components/RoomLink";
import { LOGO_SIZE } from "@/components/Logo";
import { OrgBrand, type Brand } from "@/components/OrgBrand";
import type { ShellNav } from "@/lib/nav-shell";
import { clubScreens } from "@/lib/shell-here";
import { AccountMenu, type AccountMenuProps } from "./AccountMenu";

/**
 * THE ONE TOP BAR: whose app and which club, the club's rooms, the guide, and More (the rest of the menu and the account). It holds
 * nothing about the event: that is the rail's. So it needs no event, and is drawn on every console screen.
 */
export interface TopBarProps {
  brand?: Brand | null;
  club: ShellNav["club"];
  help: ShellNav["help"];
  account: Omit<AccountMenuProps, "here">;
}

export function TopBar({ brand, club, help, account, here = "" }: TopBarProps & { here?: string }) {
  return (
    <header className="app-sidebar no-print sh-frame sh-bar">
      <div className="sh-brand">
        <OrgBrand brand={brand} size={LOGO_SIZE.sm} />
      </div>
      <nav className="sh-club" aria-label={club.label}>
        {/* A room this person has no door to is not drawn: an empty link would go nowhere (as the account menu's rows). */}
        {club.rows.map(
          (r) =>
            r.href && (
              <Link key={r.key} href={r.href} prefetch={false} className="sh-top-link" aria-current={clubScreens([r]).includes(here) ? "page" : undefined}>
                {r.label}
              </Link>
            ),
        )}
      </nav>
      {help?.href && (
        <Link href={help.href} prefetch={false} className="sh-top-link sh-help" aria-current={clubScreens([help]).includes(here) ? "page" : undefined}>
          {help.label}
        </Link>
      )}
      <AccountMenu {...account} here={here} />
    </header>
  );
}
