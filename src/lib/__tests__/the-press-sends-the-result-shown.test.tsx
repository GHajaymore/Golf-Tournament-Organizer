import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmMatchResult } from "@/components/ConfirmMatchResult";
import { KnockoutTies } from "@/components/KnockoutTies";
import { EndCheckPanel, type EndCheckView } from "@/components/PlayGroupKeeping";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { CARD_CHANGED_BEFORE_SIGNING, CERTIFIED_LINE, FOLLOWER_CERTIFIED_LINE } from "@/lib/domain/card-approval";
import { concessionMark } from "@/lib/domain/concession-stands";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A PRESS ON A RESULT SENDS THE RESULT ON THE SCREEN (19 Dec 2026), from every screen that has one: Confirm, Dispute, Approve and
 * Clear. What the club does with it is `a-save-names-its-match.audit.test.ts`; here, that the real screens send what they show,
 * and that "Approve" marks only the matches the club says it approved.
 */
const club = vi.hoisted(() => ({ calls: [] as { name: string; args: unknown[] }[], says: {} as Record<string, unknown>, drawnAgain: 0 }));
vi.mock("@/app/actions/tournament", () => {
  const at = (name: string) => async (...args: unknown[]) => {
    club.calls.push({ name, args });
    if (club.says[name] instanceof Error) throw club.says[name];
    return club.says[name] ?? { ok: true };
  };
  return {
    saveMatchHoles: at("saveMatchHoles"), applyMatchResult: at("applyMatchResult"), saveMatchScorecard: at("saveMatchScorecard"), clearMatch: at("clearMatch"),
    confirmMatch: at("confirmMatch"), confirmMatches: at("confirmMatches"), disputeMatch: at("disputeMatch"), forfeitMatch: at("forfeitMatch"), reopenMatch: at("reopenMatch"),
    recordTieResult: at("recordTieResult"), approveBracketReport: at("approveBracketReport"), rejectBracketReport: at("rejectBracketReport"), keepMyMatchResult: at("keepMyMatchResult"),
  };
});
vi.mock("@/app/actions/play", () => {
  const at = (name: string) => async (...args: unknown[]) => {
    club.calls.push({ name, args });
    return club.says[name] ?? { ok: true };
  };
  return {
    keepGroup: at("keepGroup"), handOverGroup: at("handOverGroup"), confirmPlayMatch: at("confirmPlayMatch"), disputePlayMatch: at("disputePlayMatch"),
    disputePlayCard: at("disputePlayCard"), certifyPlayCard: at("certifyPlayCard"),
  };
});
vi.mock("@/app/actions/knockout-results", () => ({ undoTieResult: async () => ({ ok: true }) }));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: async () => ({ ok: true }) }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: () => null }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: () => void (club.drawnAgain += 1) }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const n = null;
/** "2&1" over four holes, by hand: two up with one to play is over on the 3rd. */
const TWO_AND_ONE: HoleResult[] = ["H", "A", "A", n];
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  // Clear asks first, and its yes is on the line under it (1 Jan 2027).
  if (name === "Clear") phone.press(phone.button("Clear the match"));
  await wait();
};
/** The press throws, and the club cannot be asked why: what Next hands a screen for a fault of our own. */
const throwsFor = (name: string) => {
  club.says[name] = new Error("blanked in production");
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
  return vi.spyOn(console, "error").mockImplementation(() => {});
};
const sent = (name: string) => club.calls.filter((c) => c.name === name).map((c) => c.args);

const theMatch = (id: string, over: Partial<EntryMatch> = {}): EntryMatch => ({
  id, aId: `${id}a`, bId: `${id}b`, aName: `Ann ${id}`, bName: `Ben ${id}`, aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
  holes: TWO_AND_ONE, status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n], ...over,
});
const scoreEntry = async (...matches: EntryMatch[]) => {
  phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={matches} format="Match Play" isStaff isAdmin scoreInput="hole-results" />);
  await wait();
};

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { calls: [], says: {}, drawnAgain: 0 });
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Score entry", () => {
  it.each([
    { button: " Confirm result", action: "confirmMatch", answer: { ok: true, status: "confirmed", outstanding: 0 } },
    { button: " Dispute", action: "disputeMatch", answer: { ok: true } },
  ])("$action: the card on the screen, and the concession it says", async ({ button, action, answer }) => {
    club.says[action] = answer;
    await scoreEntry(theMatch("m1"));
    await press(button);
    expect(sent(action)).toEqual([["m1", { card: TWO_AND_ONE, forfeitedBy: "" }]]);
    club.calls = [];
    phone.show(<i />);
    await scoreEntry(theMatch("m2", { holes: [n, n, n, n], forfeitedBy: "m2b" }));
    await press(button);
    expect(sent(action)).toEqual([["m2", { card: [n, n, n, n], forfeitedBy: "m2b" }]]);
  });

  /** Golf's ruling, 24 Dec 2026: only a page that drew the concession may set a card over it, and "Save them now" is a press for every match that waits. */
  it("a hole tapped: the concession the screen draws; and none when Save them now sends it again", async () => {
    const conceded = { forfeitedBy: "m1b" };
    const quiet = throwsFor("saveMatchHoles");
    await scoreEntry(theMatch("m1", { holes: ["H", "A", n, n], ...conceded }));
    await press("Hole 3 halved");
    expect(sent("saveMatchHoles").map((a) => a[5]), "CONTROL: the tap").toEqual([concessionMark(conceded)]);
    expect(concessionMark(conceded), "CONTROL: a mark, and not the empty one").not.toBe("");
    delete club.says.saveMatchHoles;
    await press(/Save them now/);
    expect(sent("saveMatchHoles").map((a) => [a[1], a[5]]).slice(1)).toEqual([[["H", "A", "H", n], ""]]);
    quiet.mockRestore();
  });

  it("Clear: the concession it says and each player's strokes, beside the cards it started from", async () => {
    await scoreEntry(theMatch("m1", { forfeitedBy: "m1b", bStrokes: [5, n, n, n] }));
    await press("Clear");
    // Then the place held for what a page of before showed, which this page says nothing in; its order goes after that, where it has one.
    expect(sent("clearMatch")).toEqual([["m1", ["m1a", "m1b"], [TWO_AND_ONE], "m1b", { A: [[n, n, n, n]], B: [[5, n, n, n]] }, undefined]]);
  });

  describe("Approve, over a list", () => {
    const FOUR = ["m1", "m2", "m3", "m4"];
    /** Thirteen matches bring the filter; four of them are finished. */
    const thirteen = Array.from({ length: 13 }, (_, i) => theMatch(`m${i + 1}`, i < 4 ? {} : { holes: [n, n, n, n] }));
    const chip = (name: string) => phone.box.all().some((x) => x.nodeName === "BUTTON" && x.textContent === name);
    const approve = async () => {
      await scoreEntry(...thirteen);
      await press("Awaiting approval 4");
      await press(/Approve 4 shown results/);
    };

    it("sends each with the result it shows", async () => {
      club.says.confirmMatches = { ok: true, confirmed: 4, approved: FOUR, left: [] };
      await approve();
      expect(sent("confirmMatches")).toEqual([[FOUR.map((id) => ({ id, card: TWO_AND_ONE, forfeitedBy: "" }))]]);
      expect(phone.text()).toContain("Approved 4 results.");
      expect(chip("Final 4")).toBe(true);
    });

    it("marks only the ones the club approved, or says are already signed off, and says which were not and why", async () => {
      club.says.confirmMatches = {
        ok: true,
        confirmed: 1,
        approved: ["m1"],
        left: [{ id: "m2", is: "changed", standing: "Ben m2 won 3&2" }, { id: "m3", is: "disputed", standing: null }, { id: "m4", is: "signed-off", standing: null }],
      };
      await approve();
      expect(chip("Awaiting approval 1")).toBe(true);
      expect(chip("Disputed 1")).toBe(true);
      expect(chip("Final 2")).toBe(true);
      expect(phone.text()).toContain("Approved 1 result. Not approved: Ann m2 v Ben m2 (the result is now: Ben m2 won 3&2); Ann m3 v Ben m3 (disputed); Ann m4 v Ben m4 (already signed off).");
    });

    it("a press that throws says so, marks nothing, and can be pressed again", async () => {
      const told = throwsFor("confirmMatches");
      await approve();
      expect(phone.text()).toContain("Something went wrong, and it may not have gone through.");
      expect(chip("Awaiting approval 4")).toBe(true);
      expect(told, "the fault is left in the browser's own record").toHaveBeenCalledWith(club.says.confirmMatches);
      club.says.confirmMatches = { ok: true, confirmed: 4, approved: FOUR, left: [] };
      await press(/Approve 4 shown results/);
      expect(chip("Final 4")).toBe(true);
    });
  });
});

describe("the sign-off above a match kept by tapping", () => {
  const seen = { card: TWO_AND_ONE, forfeitedBy: "" };
  const draw = () => phone.show(<ConfirmMatchResult matchId="m1" result="Ann Zz won 2&1" seen={seen} />);

  it("sends the result it says, and the page is drawn again", async () => {
    club.says.confirmMatches = { ok: true, confirmed: 1, approved: ["m1"], left: [] };
    draw();
    await press(" Confirm result");
    expect(sent("confirmMatches")).toEqual([[[{ id: "m1", ...seen }]]]);
    expect(club.drawnAgain).toBe(1);
  });

  it("not signed off: it says why, and does not draw the page again as if it were", async () => {
    club.says.confirmMatches = { ok: true, confirmed: 0, approved: [], left: [{ id: "m1", is: "changed", standing: "Ben Yy won 3&2" }] };
    draw();
    await press(" Confirm result");
    expect(phone.find("the refusal", (x) => x.getAttribute("role") === "alert").textContent).toContain("a result you have not seen: Ben Yy won 3&2. Nothing was confirmed.");
    expect(club.drawnAgain).toBe(0);
  });

  it("a press that throws keeps the card, says so beside the button, and does not draw the page again", async () => {
    throwsFor("confirmMatches");
    draw();
    await press(" Confirm result");
    expect(phone.find("the refusal", (x) => x.getAttribute("role") === "alert").textContent).toContain("Something went wrong, and it may not have gone through.");
    expect(phone.button(" Confirm result").props.disabled).toBe(false);
    expect(club.drawnAgain).toBe(0);
  });
});

describe("the end-of-round check on a round code", () => {
  const seen = { card: TWO_AND_ONE, forfeitedBy: "" };
  const check: EndCheckView = { kind: "match", matchId: "m1", over: true, status: "pending", author: false, inMatch: true, agreed: false, result: "Ann Zz won 2&1", seen };

  it("says the result it asks about, and both answers send that one", async () => {
    club.says.confirmPlayMatch = { ok: false, error: "Changed." };
    phone.show(<EndCheckPanel check={check} />);
    expect(phone.text()).toContain("Ann Zz won 2&1");
    await press(" Confirm the result");
    expect(sent("confirmPlayMatch")).toEqual([["m1", seen]]);
    await press("That’s not right");
    await press("Yes, it’s not right");
    expect(sent("disputePlayMatch")).toEqual([["m1", seen]]);
  });
});

describe("a player's own card, on a phone that follows the group", () => {
  const check: EndCheckView = { kind: "card", drawnFor: { stageId: "s1", playerId: "p1" }, complete: true, status: "entered", disputable: false, revision: "r1" };

  it("is certified as it is drawn here, and the phone is told the card's number since, for it may keep that card itself a moment later", async () => {
    const told: (number | undefined)[] = [];
    club.says.certifyPlayCard = { ok: true, writeNo: 9 };
    phone.show(<EndCheckPanel check={check} onSigned={(writeNo) => void told.push(writeNo)} />);
    await press(/Confirm my card/);
    expect(sent("certifyPlayCard")).toEqual([[{ stageId: "s1", playerId: "p1" }, "r1"]]);
    expect(told).toEqual([9]);
    expect(phone.text(), "and who to ask").toContain(FOLLOWER_CERTIFIED_LINE);
  });

  // This phone has no Change my card, so neither line names one.
  it.each([
    { status: "certified", line: FOLLOWER_CERTIFIED_LINE },
    { status: "approved", line: CERTIFIED_LINE.approved },
  ])("case 52: $status already when the page is drawn: it says so, and who to ask if a score is wrong", async ({ status, line }) => {
    phone.show(<EndCheckPanel check={{ ...check, status }} />);
    expect(phone.text()).toContain(line);
    expect(line).toMatch(/Ask the committee if a score is wrong\.$/);
    expect(phone.text()).not.toMatch(/Change my card|Confirm my card/);
  });

  it("is not certified where the group's scorer has changed it since: the page says so, and nothing is told", async () => {
    const told: (number | undefined)[] = [];
    club.says.certifyPlayCard = { ok: false, error: CARD_CHANGED_BEFORE_SIGNING };
    phone.show(<EndCheckPanel check={check} onSigned={(writeNo) => void told.push(writeNo)} />);
    await press(/Confirm my card/);
    expect(phone.text()).toContain(CARD_CHANGED_BEFORE_SIGNING);
    expect(told).toEqual([]);
  });
});

describe("the play-off for third", () => {
  it("is cleared by its card, by who conceded it, by the strokes the list was drawn with and by the winner it showed", async () => {
    const thirdPlace = { matchId: "m1", a: { id: "a", name: "Ann Zz" }, b: { id: "b", name: "Ben Yy" }, state: "decided" as const, winnerId: "a", stands: [n, n, n, n], concededBy: "b", strokes: { A: [[4, n, n, n]], B: [] } };
    phone.show(<KnockoutTies ties={[]} waiting={0} thirdPlace={thirdPlace} />);
    await press("Change result, play-off for third");
    await press("Clear the result");
    expect(sent("clearMatch")).toEqual([["m1", ["a", "b"], [[n, n, n, n]], "b", { A: [[4, n, n, n]], B: [] }, "a"]]);
  });

  // Golf Product Lead, 24 Dec 2026, sheet s, case 18: a press carries the concession its card drew, so one it did not draw stands.
  it.each(["", "b"])("its result goes with the concession its card drew: %j", async (concededBy) => {
    const thirdPlace = { matchId: "m1", a: { id: "a", name: "Ann Zz" }, b: { id: "b", name: "Ben Yy" }, state: "to-play" as const, winnerId: "", stands: [n, n, n, n], concededBy, strokes: { A: [], B: [] } };
    phone.show(<KnockoutTies ties={[]} waiting={0} thirdPlace={thirdPlace} />);
    await press("Ann Zz won");
    expect(sent("keepMyMatchResult").map((a) => [a[0], a[1], a[7]])).toEqual([["m1", "A", concededBy]]);
  });
});
