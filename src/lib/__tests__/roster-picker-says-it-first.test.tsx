import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** What each press sent, and what the club does with it: the test says which. */
const club = vi.hoisted(() => ({ sent: [] as unknown[], answer: async (): Promise<unknown> => ({ ok: true }) }));
vi.mock("@/app/actions/roster", () => {
  const press = (what: unknown) => {
    club.sent.push(what);
    return club.answer();
  };
  return { addMembersToEvent: press, addWholeRosterToEvent: press };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/registration",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a> }));

import { RosterPicker } from "@/components/RosterPicker";
import type { RosterCandidate } from "@/lib/services/roster";
import { pressFailureWords } from "@/lib/press-in-words";
import { PLAYER_ACCESS_LABEL } from "@/lib/tournament-settings";
import { act, pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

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
 * THE WHOLE ROSTER IN ONE PRESS, SAID BEFORE IT IS PRESSED (20 Dec 2026, journey decision row 5).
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

/** Somebody who can be ticked and whom the one press leaves to her, for this reason. */
const named = (id: string, leftOut: RosterCandidate["leftOut"], over: Partial<RosterCandidate> = {}): RosterCandidate => ({ ...member(id, null), leftOut, ...over });
const SAME_NAME = "Same name as somebody already entered. Tick only if this is a different person.";
const TWIN = "Same name as another member on the roster. Tick only if this is a different person.";
const GUEST = "Has only played here as a guest. Tick if they are playing.";

/**
 * WHAT THE ONE PRESS LEAVES TO A TICK IS SAID ON THE ROW SHE TICKS (20 Dec 2026, UI/UX M1 to M3).
 *
 * After publish the one press is gone and "Select all" is not, so ticking everybody puts in the very names the one press held back.
 * The reason was drawn only beside the one press; it is on the row now, whichever way in is offered.
 */
describe("the row says what to check before it is ticked", () => {
  it("a name already entered, a name twice on the roster, and somebody who has only been a guest", () => {
    const html = render([named("a", "same-name"), named("b", "twin"), named("c", "guest"), member("d", null)]);
    for (const words of [SAME_NAME, TWIN, GUEST]) expect(html.split(words), words).toHaveLength(2);
  });

  it("one line a person: what stops them comes before what to check", () => {
    const html = render([named("a", "guest", { missing: "mobile" }), member("b", null)]);
    expect(html).toContain("Needs a mobile number");
    expect(html).not.toContain(GUEST);
  });

  it("above Select all it says how many share a name, until the one press is there to leave them out", () => {
    const one = "1 of these members shares a name with somebody else. Check the row before you select all.";
    const two = "2 of these members share a name with somebody else. Check their rows before you select all.";
    const html = render([named("a", "same-name"), named("b", "twin"), named("c", "guest"), member("d", null), member("e", null)]);
    expect(html).toContain(two);
    expect(html.indexOf(two)).toBeLessThan(html.indexOf("Select all"));
    expect(render([named("a", "twin"), named("c", "guest")])).toContain(one);
    // CONTROL: nobody shares a name; one who cannot be entered at all is not counted.
    expect(render([named("c", "guest"), member("d", null)])).not.toContain("with somebody else");
    expect(render([named("a", "same-name", { missing: "mobile" }), member("d", null)])).not.toContain("with somebody else");
    const offered = renderToStaticMarkup(
      <RosterPicker candidates={[named("a", "same-name"), member("d", null), member("e", null)]} eventName="Saturday Stableford" locked={false} whole={{ places: null }} />,
    );
    expect(offered, "CONTROL: the one press is offered").toContain("Add all 2 members");
    expect(offered).not.toContain("with somebody else");
    expect(offered, "the row's own words stay").toContain(SAME_NAME);
  });

  it("with nobody left to tick it does not say everybody is in: who is not, and why, is one press away", () => {
    const html = render([named("a", null, { entered: true }), named("b", "withdrawn", { entered: true }), named("c", "waiting", { entered: true })]);
    expect(html).toContain("Nobody is left to add from the roster.");
    expect(html).not.toContain("already in this field");
    expect(html).toContain("2 are not in the field. See who, and why");
    expect(html).toContain("Withdrew from this tournament: Member b");
    expect(render([named("a", null, { entered: true })]), "CONTROL: everybody is in").not.toContain("not in the field");
  });
});

/**
 * A PRESS THAT DID NOT ANSWER KEEPS THE SCREEN AND SAYS WHAT IS KNOWN (UI/UX M4 and M5). The ticks' press threw, and the error page took
 * the card and the ticks away. Where nobody can say whether they went in, pressing again is safe here, and that is what it says.
 */
describe("a press with no answer", () => {
  const NOBODY_TWICE = "We cannot tell whether they went in. Press it again when you have a signal: nobody goes in twice.";
  const people = [member("a", null), member("b", null), named("c", "withdrawn", { entered: true })];
  const card = (candidates = people) => <RosterPicker candidates={candidates} eventName="Saturday Stableford" locked={false} whole={{ places: null }} />;
  const PRESSES = { "the ticks": /Add 1 member to Saturday Stableford/, "the one press": /Add all 2 members to Saturday Stableford/ };
  let screen: Awaited<ReturnType<typeof pressable>>;
  let written: ReturnType<typeof vi.spyOn>;
  const box = (who: string) =>
    screen.find(who, (n) => n.nodeName === "LABEL" && n.textContent.includes(who)).all().find((n) => n.nodeName === "INPUT")!;
  const press = async (which: RegExp) => {
    screen.press(screen.button(which));
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
  };

  beforeEach(async () => {
    club.sent.length = 0;
    theClubAnswers(ALL_WELL);
    written = vi.spyOn(console, "error").mockImplementation(() => {});
    screen = await pressable(card());
    screen.fire(box("Member a"), "onChange");
  });
  afterEach(() => {
    screen.close();
    written.mockRestore();
    vi.unstubAllGlobals();
  });

  for (const [name, which] of Object.entries(PRESSES)) {
    it(`no signal, ${name}: nobody was added, and the tick stays`, async () => {
      phoneHasNoSignal();
      club.answer = async () => { throw new TypeError("Failed to fetch"); };
      await press(which);
      expect(screen.text()).toContain("Nobody was added, because there is no signal. Press it again when the signal is back.");
      expect(box("Member a").props.checked, "the tick was lost").toBe(true);
    });

    it(`an answer that was lost, ${name}: it cannot tell, and pressing again is safe`, async () => {
      const lost: [unknown, Parameters<typeof theClubAnswers>[0]][] = [
        [new TypeError("Failed to fetch"), ALL_WELL],
        [new TypeError("Failed to fetch"), "nothing"],
        [new Error("An unexpected response was received from the server."), ALL_WELL],
      ];
      for (const [fault, says] of lost) {
        theClubAnswers(says);
        club.answer = async () => { throw fault; };
        await press(which);
        expect(screen.text(), String(fault)).toContain(NOBODY_TWICE);
        expect(box("Member a").props.checked, "the tick was lost").toBe(true);
      }
      expect(club.sent, "CONTROL: every press was sent").toHaveLength(lost.length);
    });

    it(`signed out, ${name}: the shared words, since nothing was done`, async () => {
      theClubAnswers({ signedIn: false, reaches: false });
      club.answer = async () => { throw new Error("Not authenticated"); };
      await press(which);
      expect(screen.text()).toContain(pressFailureWords("signed-out", { not: "Nobody was added", nothingTyped: true }));
      expect(screen.text()).not.toContain("nobody goes in twice");
    });
  }

  it("CONTROL: an answer that came back is drawn, and says who was left out once", async () => {
    club.answer = async () => ({
      ok: true, added: 2, waitlisted: 0, skipped: 0, needContact: [], needPhone: [], noEmailYet: [], alreadyIn: 0,
      leftOut: [{ name: "Member c", why: "withdrawn" }],
    });
    await press(PRESSES["the one press"]);
    // WHO the button showed, in its order, and never only how many (25 Dec 2026).
    expect(club.sent).toEqual([["a", "b"]]);
    screen.show(card(people.map((p) => ({ ...p, entered: true }))));
    expect(screen.text()).toContain("Added 2 members to the field.");
    expect(screen.text()).toContain("Not added");
    expect(screen.text()).toContain("Nobody is left to add from the roster.");
    expect(screen.text().split("Withdrew from this tournament"), "the same names twice on one card").toHaveLength(2);
  });

  it("the club says the list changed: it says so, and the next press sends the people drawn since, though the number is the same", async () => {
    club.answer = async () => ({ ok: false, error: "zz the roster changed" });
    await press(PRESSES["the one press"]);
    expect(screen.text()).toContain("zz the roster changed");
    screen.show(card([member("a", null), named("b", "guest"), member("d", null)]));
    await press(PRESSES["the one press"]);
    expect(club.sent).toEqual([["a", "b"], ["a", "d"]]);
  });
});
