import { expect, it, vi } from "vitest";

/**
 * A LEAGUE THAT HOLDS PLAY-OFFS, WHILE THEY ARE HELD FOR LATER: the line under the choice says they stay only while a size is chosen
 * (30 Dec 2026, `held-for-later`). With No play-offs chosen it says what that means, and choosing the size again brings the first line back.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), usePathname: () => "/teams", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/league", () => ({ setLeagueSettings: async () => ({ ok: true }) }));
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} }));

import { LeagueSettings } from "@/components/LeagueSettings";
import { LEAGUE_PLAYOFFS_STAY } from "@/lib/domain/held-for-later";
import { byId, draw, typeInto } from "./untouched-money-box-harness";

it("No play-offs chosen: the line no longer says the play-offs stay", async () => {
  const screen = await draw(<LeagueSettings points="match" matchBonus={2} pairs={2} playoffs={4} playoffsHeld absentPair="loses" canEdit locked={false} />);
  const line = () => byId(screen, "league-playoffs").parentNode!.textContent;
  expect(line(), "CONTROL: 4 is what the league holds").toContain(LEAGUE_PLAYOFFS_STAY);
  await typeInto(byId(screen, "league-playoffs"), "0");
  expect(line()).toContain("The season table is the final word.");
  expect(line(), "it says they stay beside the choice to take them off").not.toContain(LEAGUE_PLAYOFFS_STAY);
  await typeInto(byId(screen, "league-playoffs"), "4");
  expect(line()).toContain(LEAGUE_PLAYOFFS_STAY);
});
