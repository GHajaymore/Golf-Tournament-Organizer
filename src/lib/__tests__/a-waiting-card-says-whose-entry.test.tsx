import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * THE WAITING CARD SAYS WHOSE ENTRY IT IS, and names the way out for anybody else holding the phone.
 *
 * Drawn from the server half, with the viewer the player screens' one door resolves: a guest's own pass shows that
 * guest's name; with no pass no name is shown, not even the signed-in person's. The button the sentence names is read
 * off the real button (`GuestForget`), never assumed.
 *
 * Break-it (each seen red): show the name whether or not there is a pass (in both halves: either alone keeps it off); leave the name out of the
 * card; write the button's words differently in `GUEST_WORDS.notYou`.
 */

type Viewer = { name: string; guest: null | { passId: string; version: number; playerId: string; eventId: string; status: string } };
const now = vi.hoisted(() => ({ viewer: null as unknown as Viewer }));

vi.mock("@/lib/page-helpers", () => ({ requirePlayerViewer: async () => now.viewer }));
vi.mock("@/lib/services/organization", () => ({ formattingForEvent: async () => ({ locale: "en-US", currency: "USD" }) }));
vi.mock("@/lib/services/club-clock", () => ({ zoneOfEvent: async () => "America/New_York" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/actions/player-link", () => ({ choosePlayerView: async () => {}, forgetThisPhone: async () => {} }));

import { GuestWaitingCard } from "@/components/GuestWaitingCard";
import { GuestForget } from "@/components/GuestLinkControls";
import { GUEST_WORDS } from "@/lib/domain/guest-entry";

const pass = (passId: string) => ({ passId, version: 1, playerId: `player-${passId}`, eventId: "e", status: "pending" });
/** What a person reads: the markup without its tags. */
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

async function cardFor(viewer: Viewer): Promise<string> {
  now.viewer = viewer;
  return words(renderToStaticMarkup(await GuestWaitingCard({ eventName: "zz Spring Outing", dates: "12 Jun 2027" })));
}

describe("the waiting card says whose entry it is", () => {
  beforeEach(() => {
    now.viewer = { name: "", guest: null };
  });

  it("names the guest whose pass it is, and nobody else", async () => {
    const wren = await cardFor({ name: "Wren Calloway", guest: pass("a") });
    expect(wren).toContain("Asking to play as Wren Calloway");
    expect(wren).toContain("Not you? Press Forget me on this phone, then ask again from the sign-up link.");
    const alder = await cardFor({ name: "Alder Pennick", guest: pass("b") });
    expect(alder).toContain("Asking to play as Alder Pennick");
    expect(alder).not.toContain("Wren Calloway");
  });

  it("with no pass it names nobody", async () => {
    const none = await cardFor({ name: "Wren Calloway", guest: null });
    expect(none, "the card itself was drawn (control)").toContain("zz Spring Outing");
    expect(none).toContain(GUEST_WORDS.waitingLead);
    expect(none).not.toContain("Wren Calloway");
    expect(none).not.toContain(GUEST_WORDS.askingAs);
    expect(none).not.toContain("Not you?");
  });

  it("the button it names is the real button, in the same words", () => {
    const button = words(renderToStaticMarkup(<GuestForget />));
    expect(button.length).toBeGreaterThan(0);
    expect(GUEST_WORDS.notYou).toContain(`Press ${button},`);
  });
});
