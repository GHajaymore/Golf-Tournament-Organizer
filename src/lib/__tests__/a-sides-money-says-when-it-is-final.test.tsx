import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/skins", () => ({ saveSkinsPot: vi.fn(), setSkinsEntrants: vi.fn(), removeSkinsPot: vi.fn(), confirmSkinsEntry: vi.fn() }));
vi.mock("@/app/actions/bet-name", () => ({ renameBet: vi.fn() }));

import { RoundMoney } from "@/components/RoundMoney";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import type { RoundMoneyRow, RoundMoneyView } from "@/lib/services/expenses";
import { CARDS_NOT_RETURNED, FINAL_AT_THE_CLOSE, HOLES_BLANK, WON_SHOWS_LATER, withoutTags } from "./skins-pot-words";

/**
 * WHAT A ROUND OF SIDES' CARDS SAYS WHILE ITS MONEY WAITS (Golf Product Lead, 24 Dec 2026). Nobody can return a side's
 * stroke-play card: the close does. So "cards not returned yet" would leave a club waiting for something nobody can do, and
 * "once every hole is in" is already true. Both ways round: a side's round never says the first, and a single player's
 * round never says "final when the round is closed", because his card CAN be returned before it.
 */
const row = (over: Partial<RoundMoneyRow>): RoundMoneyRow => ({
  stageId: "s1", label: "Round 1", final: false, holesReturned: 18, holeCount: 18, matchesTotal: 0, matchesOver: 0,
  cardsToReturn: 4, waitsForTheClose: true, potWaits: false, sharedBall: false, yourCents: 0, standing: [], settledSoFarCents: 0, settledSoFarFrom: [],
  inDispute: false, ...over,
});
const settled = row({ stageId: "s0", label: "Round 0", final: true, cardsToReturn: 0, waitsForTheClose: false, yourCents: 500, standing: [{ playerId: "ann", name: "zz-Ann", netCents: 500 }] });
const money = (rounds: RoundMoneyRow[]) => {
  const anyFinal = rounds.some((r) => r.final);
  const view: RoundMoneyView = {
    playerId: "ann", rounds, yourTotalCents: anyFinal ? 500 : 0, outingStanding: [], anyFinal, anyGame: true, stake: { games: 1, cents: 1000 },
  };
  return withoutTags(renderToStaticMarkup(<RoundMoney view={view} />)).replace(/\s+/g, " ");
};
const AT_THE_CLOSE = "(every hole in, final when the round is closed)";
const TO_RETURN = "(every hole in, cards not returned yet)";

describe("the money card's line for a round of sides' cards", () => {
  it("the only round: nothing is settled, and the line says what it waits for", () => {
    const said = money([row({})]);
    expect(said).toContain(`Nothing settled yet: Round 1 ${AT_THE_CLOSE}.`);
    expect(said, "every hole IS in").not.toContain("worked out once every hole is in");
    expect(said).not.toContain(TO_RETURN);
    expect(said, "her stake is still shown").toMatch(/10\.00 in/);
  });

  it("beside a round that has paid: named in the line of rounds still being played, by its own label", () => {
    const said = money([settled, row({ label: "Week 7" }), row({ stageId: "s2", label: "Week 8", waitsForTheClose: false, cardsToReturn: 0, holesReturned: 9 })]);
    expect(said).toContain(`Still being played: Week 7 ${AT_THE_CLOSE}, Week 8 (9/18 holes in).`);
    expect(said).not.toContain(TO_RETURN);
  });

  it("a score in dispute is said first: the committee settles that before anybody closes the round", () => {
    expect(money([row({ inDispute: true })])).toContain("a score in Round 1 is in dispute");
    expect(money([settled, row({ inDispute: true })])).toContain("Round 1 (a score is in dispute)");
    expect(money([settled, row({ inDispute: true })])).not.toContain(AT_THE_CLOSE);
  });

  it("single players' cards only written down keep their own words", () => {
    const said = money([settled, row({ waitsForTheClose: false })]);
    expect(said).toContain(`Round 1 ${TO_RETURN}`);
    expect(said).not.toContain(AT_THE_CLOSE);
    expect(money([row({ waitsForTheClose: false })]), "and the only round keeps the line it had").not.toContain(AT_THE_CLOSE);
  });
});

describe("the skins pot's line", () => {
  const card = (over: Partial<SkinsView>) => {
    const view: SkinsView = {
      buyInCents: 1000, stakeNote: "", net: false, scope: "full", roundHoles: 18, entrantIds: ["ann", "bea"], pendingIds: [],
      field: [{ id: "ann", name: "zz-Ann", playing: true }, { id: "bea", name: "zz-Bea", playing: true }],
      result: {
        potCents: 2000, claimedSkins: 1, unclaimedSkins: 17, carryCents: 0, provisional: true, shares: [],
        skinsByPlayer: [{ playerId: "ann", skins: 1 }, { playerId: "bea", skins: 0 }],
      },
      inDispute: false, transfers: [], nameById: { ann: "zz-Ann", bea: "zz-Bea" }, holes: [], ...over,
    };
    return withoutTags(renderToStaticMarkup(<SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={view} />)).replace(/\s+/g, " ");
  };

  it.each([
    { waits: "the close, on sides' cards", over: { finalAtTheClose: true }, says: FINAL_AT_THE_CLOSE },
    { waits: "single players' cards to be returned", over: { cardsNotReturned: true }, says: CARDS_NOT_RETURNED },
    { waits: "a hole with no score", over: {}, says: HOLES_BLANK },
  ])("waiting for $waits, it says that and neither of the others", ({ over, says }) => {
    const said = card(over);
    expect(said).toContain(`${says} ${WON_SHOWS_LATER}`);
    for (const other of [FINAL_AT_THE_CLOSE, CARDS_NOT_RETURNED, HOLES_BLANK].filter((w) => w !== says)) expect(said).not.toContain(other);
  });
});
