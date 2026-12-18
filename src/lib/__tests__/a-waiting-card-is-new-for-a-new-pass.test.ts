import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement } from "react";

/**
 * AN OPEN WAITING CARD IS A NEW CARD WHEN THE PHONE'S PASS CHANGES (QA NO-GO on #1680; Security SHOULD 1).
 *
 * The card reads the code held in page memory once, when it mounts. Two tabs on one shared phone: tab 1 shows guest A's
 * waiting card with A's code; A presses Forget in tab 2, and guest B types B's own code there. Tab 1's Check now (or its
 * timer) refreshes it in place, and the layout now draws the card for B's pass. Without a key the SAME card instance is
 * kept, its mount effect does not run again, and A's code stays on B's screen. The server half keys the card by its
 * pass, so React draws a new one, which asks for the code for B's pass and is given nothing.
 *
 * Asked of the server half itself: the element it returns carries the pass as its key, and two passes give two keys.
 *
 * Break-it (seen red): drop `key={pass ?? "none"}` from `GuestWaitingCard.tsx`.
 */

const viewer = vi.hoisted(() => ({ guest: null as null | { passId: string; version: number } }));

vi.mock("@/lib/page-helpers", () => ({
  requirePlayerViewer: async () => ({ guest: viewer.guest ? { ...viewer.guest, playerId: "p", eventId: "e", status: "pending" } : null }),
}));

vi.mock("@/lib/services/organization", () => ({ formattingForEvent: async () => ({ locale: "en-US", currency: "USD" }) }));
vi.mock("@/lib/services/club-clock", () => ({ zoneOfEvent: async () => "America/New_York" }));

import { GuestWaitingCard } from "@/components/GuestWaitingCard";
import { GuestWaitingCardView } from "@/components/GuestWaitingCardView";
import { guestPassTag } from "@/lib/domain/player-link";

async function cardFor(guest: null | { passId: string; version: number }): Promise<ReactElement<{ pass: string | null }>> {
  viewer.guest = guest;
  return (await GuestWaitingCard({ eventName: "zz Spring Outing", dates: "" })) as ReactElement<{ pass: string | null }>;
}

describe("an open waiting card is a new card when the phone's pass changes", () => {
  beforeEach(() => {
    viewer.guest = null;
  });

  it("the card is drawn for the viewer's own pass (control)", async () => {
    const el = await cardFor({ passId: "pass-a", version: 1 });
    expect(el.type).toBe(GuestWaitingCardView);
    expect(el.props.pass).toBe(guestPassTag("pass-a", 1));
  });

  it("its key is its pass, so another pass is another card", async () => {
    const a = await cardFor({ passId: "pass-a", version: 1 });
    const b = await cardFor({ passId: "pass-b", version: 1 });
    expect(a.key, "the card carries no key: an open card keeps the last guest's code").toBe(guestPassTag("pass-a", 1));
    expect(b.key).toBe(guestPassTag("pass-b", 1));
    expect(a.key).not.toBe(b.key);
  });

  it("a new link (version) is a new card too, and no pass has a key of its own", async () => {
    const before = await cardFor({ passId: "pass-a", version: 1 });
    const after = await cardFor({ passId: "pass-a", version: 2 });
    expect(after.key).not.toBe(before.key);
    const none = await cardFor(null);
    expect(none.key).toBe("none");
    expect(none.props.pass).toBeNull();
  });
});
