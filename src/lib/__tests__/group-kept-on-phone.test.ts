import { describe, expect, it } from "vitest";
import { GROUP_KEPT_ON_PHONE, partnersHoldUnsent, pendingKey } from "@/lib/domain/pending-card";
import { readSource } from "./source";

/**
 * "SCORES FOR YOUR GROUP ARE KEPT ON THIS PHONE" (c2b-3). A partner's holes wait on the phone until the group's screen
 * is open, and Me said nothing, so a scorer could believe the club had them. The sentence shows only while the phone
 * holds some, and goes when they are sent.
 */
describe("the group's unsent holes, on My card", () => {
  const store = (held: Record<string, string>) => (k: string) => held[k] ?? null;

  it("is asked of the phone's store for each partner, and only a partner with holes kept counts", () => {
    expect(partnersHoldUnsent("st1", ["ben", "cy"], store({}))).toBe(false);
    expect(partnersHoldUnsent("st1", ["ben", "cy"], store({ [pendingKey("st1", "cy")]: "[4,null]" }))).toBe(true);
    expect(partnersHoldUnsent("st1", [], store({ [pendingKey("st1", "cy")]: "[4]" })), "no partners, no sentence").toBe(false);
  });

  it("is about THIS round's cards: another round's kept holes say nothing", () => {
    expect(partnersHoldUnsent("st1", ["ben"], store({ [pendingKey("st2", "ben")]: "[4]" }))).toBe(false);
  });

  it("says it in the words the UI/UX Lead gave, and the card draws it only on Me, after the page is drawn", () => {
    expect(GROUP_KEPT_ON_PHONE).toBe("Scores for your group are kept on this phone and not sent. Open Group to send them.");
    const card = readSource("src/components/PlayerCard.tsx");
    // The store is read in an effect, never in the render: the server has none, so a read there is two different screens.
    const effect = card.slice(card.indexOf("useEffect(() => {", card.indexOf("const [groupKept")));
    expect(effect.slice(0, effect.indexOf("}, [who")), "read inside the effect").toContain("partnersHoldUnsent(");
    expect(card.split("partnersHoldUnsent(")).toHaveLength(2);
    expect(card).toContain('who === "me" && partners.length > 0 && groupKept');
    expect(card).toContain("{GROUP_KEPT_ON_PHONE}");
  });
});
