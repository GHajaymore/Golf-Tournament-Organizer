import type { Locator, Page } from "@playwright/test";
import { openDisclosure, openScreen } from "./index";
import { pressRadio } from "../press-radio";
import { PLAYER_TABS, playerTabHref } from "../../src/lib/domain/players-tabs";

/**
 * THE REDESIGNED "PLAYERS" ROOM (R6), as a person drives it: Entries, Flights, Teams and Cup teams are four tabs,
 * each its own address. This object opens a tab at its building address (`?stepper=1&build=1`) and finds the
 * strip and its links by role and name, never by position, so a spec that ports to the room asks here.
 */
export type PlayersTabName = "Entries" | "Flights" | "Teams" | "Cup teams";

/** Each tab's address, from the same list the strip is drawn from (`PLAYER_TABS`). */
const PATHS: Record<PlayersTabName, string> = Object.fromEntries(PLAYER_TABS.map((t) => [t.label, playerTabHref(t, "")])) as Record<PlayersTabName, string>;

export class PlayersPage {
  constructor(readonly page: Page) {}

  /** Open one tab by its address and wait for its heading. */
  async open(tab: PlayersTabName, extra = ""): Promise<void> {
    const path = PATHS[tab] + (extra ? `${PATHS[tab].includes("?") ? "&" : "?"}${extra}` : "");
    await openScreen(this.page, path);
  }

  /** The strip of tabs. */
  strip(): Locator {
    return this.page.getByRole("navigation", { name: "Players" });
  }

  /** One tab's link in the strip. */
  tab(name: PlayersTabName): Locator {
    return this.strip().getByRole("link", { name, exact: true });
  }

  /** The tab the strip marks as the one you are on. */
  current(): Locator {
    return this.strip().locator('[aria-current="page"]');
  }

  // ---- THE ENTRIES ROOM (page 80): one card, one list, one Dock

  /** The room's card, on the Entries tab. */
  entries(): Locator {
    return this.page.locator("[data-entries-screen]");
  }

  /** The room's one foot: its line, and the one filled press. */
  dock(): Locator {
    return this.entries().locator("[data-dock]");
  }

  // ---- THE FLIGHTS ROOM (page 81): one card, each flight behind its own Change, one Dock

  /** The room's card, on the Flights tab. */
  flights(): Locator {
    return this.page.locator("[data-flights-room]");
  }

  /** One flight, by its place in the list: a name can be changed, a place cannot. */
  flight(place: number): Locator {
    return this.flights().locator(".t-group").nth(place);
  }

  /** The Flights room's one foot. */
  flightsDock(): Locator {
    return this.flights().locator("[data-dock]");
  }

  /** "Customise this event", closed on arrival: how players get in, guests, and the public link. */
  customise(): Locator {
    return this.entries().getByRole("button", { name: /^Customi[sz]e this event/ });
  }

  /** Opens "Add players" and one of its three ways. */
  async addBy(way: "Club members" | "Somebody new" | "From a file"): Promise<void> {
    await openDisclosure(this.entries().locator("[data-add-players] > button"));
    await pressRadio(this.entries().getByRole("radio", { name: way, exact: true }));
  }

  /** One player's row in the list, by name. */
  row(name: string): Locator {
    return this.entries().locator("[data-field-row]").filter({ hasText: name });
  }

  /** One of the four figures over the list, each a press that shows its own rows. */
  figure(which: "confirmed" | "waitlisted" | "pending" | "no-handicap"): Locator {
    return this.entries().locator(`[data-figure="${which}"]`);
  }
}
