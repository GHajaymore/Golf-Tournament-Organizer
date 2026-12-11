import type { NavSection } from "./nav";

/**
 * WHICH ENTRY IS "HERE". The flat menu has one entry per screen, so it is the one whose address
 * this is. The lifecycle menu has one screen with two doors (Prizes & side
 * games and Winners & money; Players and Entries became ONE door, Entries, in S6a): the entry BENEATH a group is the screen itself, so it wins over the
 * group's name, and otherwise the first door in the menu's order. One entry, never two.
 *
 * In a file of its own (B180): `NavSections` is drawn by two client components on every console screen, and this is the only part
 * of `nav-lifecycle.ts` (the whole lifecycle menu, and the setup flow it orders by) it needs. `nav-lifecycle` still exports it.
 */
export function activeEntryKey(sections: readonly NavSection[], pathname: string | null): string | null {
  if (!pathname) return null;
  for (const s of sections) {
    for (const i of s.items) {
      const beneath = i.children?.find((c) => c.href === pathname);
      if (beneath) return beneath.key;
      if (i.href === pathname) return i.key;
    }
  }
  return null;
}
