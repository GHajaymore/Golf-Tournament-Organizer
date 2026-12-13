import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(), usePathname: () => "/dashboard",
}));
vi.mock("@/app/actions/tournament", () => ({ setRoundClosed: vi.fn() }));

import { CutReadyCard } from "@/components/CutReadyCard";

/**
 * THE CUT CARD NAMES WHO HAS NO CARD (2026-10-09). Approving the cut sends
 * them home with everybody else who missed it, so the committee reads their
 * names before pressing the button, not after.
 */
const render = (noCard?: string[]) =>
  renderToStaticMarkup(
    <CutReadyCard owed={false} stays="" ask="" feederId="r1" feederName="Round 1" nextName="Round 2" rule="Top 60 and ties" through={61} missed={58} noCard={noCard} />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("the cut card", () => {
  it("names the players with no card, and says what that means", () => {
    const text = render(["zz-Xanthe Quill", "zz-Yuri Blaine"]);
    expect(text).toMatch(/Every Round 1 card returned is approved/);
    expect(text).toMatch(/No card from zz-Xanthe Quill and zz-Yuri Blaine\. They miss the cut unless you enter their cards/);
  });

  it("one player reads in the singular", () => {
    expect(render(["zz-Xanthe Quill"])).toMatch(/No card from zz-Xanthe Quill\. That player misses the cut unless you enter the card/);
  });

  /**
   * N-NRMARK. By hand: twenty in the field, cut to the top 50%. Eighteen started, so nine go through; had the two with no
   * card teed off it is twenty, and ten. The figures come from `cutIfTheyStarted`; this is what the committee reads.
   */
  it("a percentage cut says who is counted as not having started, what it is taken of, and what it would be", () => {
    const notStarted = { names: ["zz-Xanthe Quill", "zz-Yuri Blaine"], starters: 18, ifStarted: { starters: 20, through: 10 } };
    const text = renderToStaticMarkup(
      <CutReadyCard owed={false} stays="" ask="" feederId="r1" feederName="Round 1" nextName="Round 2" rule="Top 50% and ties" through={9} missed={9} noCard={notStarted.names} notStarted={notStarted} />,
    ).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toMatch(/zz-Xanthe Quill and zz-Yuri Blaine are counted as not having started, so the cut is taken of 18 starters\./);
    expect(text).toMatch(/If they teed off, enter the holes played first: the cut is then taken of 20, and 10 go through\./);
    expect(render(["zz-Xanthe Quill"]), "a cut to a number of players does not ask").not.toMatch(/not having started/);
  });

  it("CONTROL: with every card in, it says so and names nobody", () => {
    const text = render([]);
    expect(text).toMatch(/All Round 1 cards are approved/);
    expect(text).not.toMatch(/No card from/);
  });
});
