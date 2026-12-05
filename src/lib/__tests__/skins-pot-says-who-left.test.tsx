import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * THE SKINS CARD SAYS WHO HAS LEFT THE FIELD (B59 N2, 2026-12-05).
 *
 * A withdrawn player who paid in stays in the pot — withdrawing is not a refund —
 * and the card named them like everybody else, so nothing said they had gone. And
 * an unpaid ask from somebody who has since withdrawn was offered as "take $10".
 * The picker half (listed ticked, unticking is the refund) needs a press, so it is
 * walked in the browser: `e2e/skins-pot.spec.ts`, "a player who paid in and then
 * withdrew …".
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
function actionModule() {
  return new Proxy(
    {},
    { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/skins", actionModule);
vi.mock("@/app/actions/bet-name", actionModule);

const { SkinsPotClient } = await import("@/components/SkinsPotClient");

const base = {
  buyInCents: 1000,
  stakeNote: "",
  net: false,
  scope: "full" as const,
  entrantIds: ["ann", "cat"],
  pendingIds: [] as string[],
  field: [
    { id: "ann", name: "zz-Ann Example", playing: true },
    { id: "eve", name: "zz-Eve Example", playing: false },
  ],
  result: {
    potCents: 2000,
    claimedSkins: 12,
    unclaimedSkins: 6,
    carryCents: 0,
    provisional: false,
    shares: [
      { playerId: "ann", skins: 12, wonCents: 2000, stakeCents: 1000, netCents: 1000 },
      { playerId: "cat", skins: 0, wonCents: 0, stakeCents: 1000, netCents: -1000 },
    ],
  },
  transfers: [],
  nameById: { ann: "zz-Ann Example", cat: "zz-Cat Example", eve: "zz-Eve Example", fay: "zz-Fay Example" },
  holes: [],
};
const card = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    <SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={{ ...base, ...over }} />,
  );

describe("a withdrawn player in the skins pot", () => {
  it("is named '(withdrawn)' on the In the pot line and in the table, and still counted in", () => {
    const html = card({ leftWords: { cat: "(withdrawn)" } });
    expect(html).toContain("In the pot — 2 players");
    expect(html, "the names line").toContain("zz-Ann Example, zz-Cat Example (withdrawn)");
    expect(html, "the table row").toMatch(/<td>zz-Cat Example \(withdrawn\)<\/td>/);
    expect(html, "somebody still playing is not marked").not.toContain("zz-Ann Example (withdrawn)");
  });

  it("CONTROL: with nobody gone, no name carries the word", () => {
    expect(card()).not.toContain("(withdrawn)");
  });

  it("a disqualified one is named as such, not as withdrawn", () => {
    const html = card({ leftWords: { cat: "(disqualified)" } });
    expect(html).toContain("zz-Cat Example (disqualified)");
    expect(html).not.toContain("(withdrawn)");
  });

  it("a payer moved to the waitlist is named '(waitlisted)', the word the pot sends (B59 N3)", () => {
    const html = card({ leftWords: { cat: "(waitlisted)" } });
    expect(html, "the names line").toContain("zz-Ann Example, zz-Cat Example (waitlisted)");
    expect(html, "the table row").toMatch(/<td>zz-Cat Example \(waitlisted\)<\/td>/);
    expect(html, "a waitlisted payer was called withdrawn").not.toContain("(withdrawn)");
  });

  it("an unpaid ask from somebody who has left is not offered to take", () => {
    const html = card({ pendingIds: ["fay", "eve"], leftWords: { cat: "(withdrawn)", fay: "(withdrawn)" } });
    expect(html, "CONTROL: an ask from a player still in the field is offered").toMatch(/zz-Eve Example — take \$10\.00/);
    expect(html, "a withdrawn player's ask was offered as money to take").not.toContain("zz-Fay Example — take");
  });

  it("and with every ask from somebody who has left, the Asked to join block is not drawn at all", () => {
    expect(card({ pendingIds: ["fay"], leftWords: { fay: "(withdrawn)" } })).not.toContain("Asked to join");
  });
});
