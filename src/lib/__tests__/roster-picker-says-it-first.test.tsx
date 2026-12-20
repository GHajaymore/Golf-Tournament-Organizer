import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/actions/roster", () => ({ addMembersToEvent: async () => ({ ok: true }), addWholeRosterToEvent: async () => ({ ok: true }) }));

import { RosterPicker } from "@/components/RosterPicker";
import type { RosterCandidate } from "@/lib/services/roster";
import { PLAYER_ACCESS_LABEL } from "@/lib/tournament-settings";

/**
 * THE ROSTER PICKER SAYS WHO CAN'T BE ENTERED BEFORE THE TICK.
 *
 * Walking the app as a new organizer (2026-09-26): eight members ticked, "Add
 * 8 members" pressed, and the answer was "Added 0 · no mobile for …" — the
 * tournament collected a mobile from every entrant (then every free club's
 * did; since 2026-10-21 only one that asks) and none of them had one on file.
 * The rule is right; learning it after the click is the fault. `missing` comes
 * from the same `contactGap` the add action refuses on (pinned in
 * entry-needs-email.test.ts), so here it is enough to pin that the picker SAYS
 * it, per row and in one summary line, and says nothing when nothing is missing.
 */

const member = (id: string, missing: RosterCandidate["missing"]): RosterCandidate => ({
  id,
  name: `Member ${id}`,
  email: "",
  handicap: 12,
  handicapType: "18",
  memberNumber: "",
  entered: false,
  missing,
  leftOut: missing,
});

const render = (candidates: RosterCandidate[]) =>
  renderToStaticMarkup(<RosterPicker candidates={candidates} eventName="Saturday Stableford" locked={false} />);

describe("the roster picker", () => {
  it("marks each member who can't be entered, and says how many", () => {
    const html = render([member("a", "mobile"), member("b", "mobile"), member("c", null)]);
    expect(html).toContain("Needs a mobile number");
    expect(html).toContain("2 of these members can&#x27;t be entered yet");
  });

  it("says none can be entered when every one is missing something", () => {
    const html = render([member("a", "mobile"), member("b", "mobile")]);
    expect(html).toContain("None of these members can be entered yet");
  });

  it("never marks a member for a missing email (Ajay, 2026-11-07: a member may enter without one)", () => {
    // Every candidate here has `email: ""`; none is missing anything the tournament needs.
    const html = render([member("a", null), member("b", null)]);
    expect(html).not.toContain("Needs an email address");
    expect(html).not.toContain(PLAYER_ACCESS_LABEL.code);
  });

  it("does not offer a sign-in setting for a missing mobile, which no setting waives (control)", () => {
    const html = render([member("a", "mobile"), member("b", "mobile")]);
    expect(html).not.toContain(PLAYER_ACCESS_LABEL.code);
  });

  it("says nothing when nobody is missing anything (control)", () => {
    const html = render([member("a", null), member("b", null)]);
    expect(html).not.toContain("Needs a mobile number");
    expect(html).not.toContain("can be entered yet");
    expect(html).not.toContain("can&#x27;t be entered yet");
  });
});

/**
 * THE WHOLE ROSTER IN ONE PRESS, SAID BEFORE IT IS PRESSED (20 Dec 2026, a first event in five presses).
 *
 * One press decides for her who goes in, so the card says how many, where they go, who is left out and that nobody is
 * sent a message, all above the button.
 */
describe("the one press for the whole roster", () => {
  const whole = (candidates: RosterCandidate[], places: number | null, locked = false) =>
    renderToStaticMarkup(<RosterPicker candidates={candidates} eventName="Saturday Stableford" locked={locked} whole={{ places }} />);
  const four = [member("a", null), member("b", null), member("c", null), member("d", "mobile")];

  it("counts who goes in, not who is on the roster, and names who is left out with the reason", () => {
    const html = whole(four, null);
    expect(html).toContain("Add all 3 members to Saturday Stableford");
    expect(html).toContain("One press puts 3 members in the field. Nobody is sent a message.");
    expect(html).toContain("1 will be left out");
    expect(html).toContain("Needs a mobile number, which this tournament asks for: Member d");
  });

  it("says how many will wait when the field has fewer places than that", () => {
    expect(whole(four, 2)).toContain("2 members in the field and 1 on the waiting list");
    expect(whole(four, 0)).toContain("The field is full, so one press puts 3 members on the waiting list");
  });

  it("is the card's one main press until somebody is ticked", () => {
    const html = whole(four, null);
    expect(html.match(/btn btn-primary/g)).toHaveLength(1);
    expect(html).toMatch(/btn btn-primary btn-block"[^>]*>(?:(?!<\/button>).)*Add all 3 members/);
  });

  it("is not drawn after publish, on a locked field, or for one person (control: the ticks stay)", () => {
    for (const html of [render(four), whole(four, null, true), whole([member("a", null), member("d", "mobile")], null)]) {
      expect(html).not.toContain("Add all");
      expect(html).toContain("Select all");
    }
  });
});
