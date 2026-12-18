import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LeaguePlayoffs } from "@/components/LeaguePlayoffs";
import type { LeaguePlayoffs as Playoffs } from "@/lib/services/league";

/**
 * A COMMITTEE DECISION A CLEAR KEPT IS SAID ON THE PLAY-OFF CARD.
 *
 * Clearing a round keeps a decision that overturned a result, and the meeting is open again. The card has to name the
 * two clubs and say when the decision applies; nothing on main drew that line in a test. Which meetings the service
 * puts in `keptDecisions` is proved on real rows in `a-kept-committee-decision-comes-back.audit.test.ts`.
 */

const NAMES = { a: "Zz Ardmore", b: "Zz Balvenie", c: "Zz Cullen", d: "Zz Dornoch" };

function card(kept: [string, string][], over: Partial<Playoffs["rounds"][number]> = {}): string {
  const playoffs: Playoffs = {
    names: NAMES,
    champion: null,
    provisional: 0,
    rounds: [
      {
        stageId: "zz-semis",
        name: "Semi-finals",
        meetings: [
          { seedA: 1, seedB: 4, clubA: "a", clubB: "d" },
          { seedA: 2, seedB: 3, clubA: "b", clubB: "c" },
        ],
        awaitingHole: [],
        keptDecisions: kept,
        decisions: [],
        ...over,
      },
    ],
  };
  // Words only: the markup between them is not what is being asked.
  return renderToStaticMarkup(<LeaguePlayoffs playoffs={playoffs} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

const SAID = "Committee decision kept. It applies once this meeting has been played again.";
const times = (text: string, part: string) => text.split(part).length - 1;

describe("a committee decision a clear kept", () => {
  it("is named on the card, with the two clubs it is about", () => {
    const text = card([["b", "c"]]);
    expect(text).toContain(`Zz Balvenie v Zz Cullen: ${SAID}`);
    expect(times(text, SAID), "the meeting with no kept decision was given one").toBe(1);
  });

  it("is said once for each meeting that has one", () => {
    const text = card([["a", "d"], ["b", "c"]]);
    expect(text).toContain(`Zz Ardmore v Zz Dornoch: ${SAID}`);
    expect(text).toContain(`Zz Balvenie v Zz Cullen: ${SAID}`);
    expect(times(text, SAID)).toBe(2);
  });

  it("CONTROL: is not said when nothing was kept, nor for a decision that stands", () => {
    expect(card([])).not.toContain("Committee decision kept");
    const standing = card([], {
      decisions: [{ clubA: "b", clubB: "c", winner: "c", overrode: true, note: "zz ineligible side", decidedBy: "Zz Organizer" }],
    });
    expect(standing).toContain("Zz Cullen through");
    expect(standing).not.toContain("Committee decision kept");
  });
});
