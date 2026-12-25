import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { VenuePrompt, type VenueCourse } from "@/components/VenuePrompt";
import { VISIBLE_CAP } from "@/lib/domain/match-filter";
import { act, pressable } from "./pressable";

/**
 * TWO SMALL FAULTS BESIDE THE SCORES (19 Dec 2026, E and F of the testers' walk of the entry screens).
 *
 * E: the tees chosen for a course went back to the usual set whenever the page was refreshed by another match's save.
 * F: "Approve 13 shown results" with its answer lost stayed on "Approving…" and could not be pressed again.
 */
const club = vi.hoisted(() => ({ asked: 0, lost: true }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/app/actions/tournament", () => {
  const unused = async () => ({ ok: true });
  return {
    saveMatchHoles: unused, applyMatchResult: unused, saveMatchScorecard: unused, clearMatch: unused, forfeitMatch: unused,
    confirmMatch: unused, disputeMatch: unused, reopenMatch: unused,
    confirmMatches: async (shown: { id: string }[]) => {
      club.asked += 1;
      if (club.lost) throw new TypeError("Failed to fetch");
      return { ok: true, confirmed: shown.length, approved: shown.map((m) => m.id), left: [] };
    },
  };
});
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn(), nameMatchVenue: vi.fn() }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

let phone: Awaited<ReturnType<typeof pressable>>;
beforeEach(async () => {
  Object.assign(club, { asked: 0, lost: true });
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
});

describe("the tees chosen for a course typed by name", () => {
  const tee = (courseId: string, name: string, position: number) => ({
    id: `${courseId}-${name}`, courseId, name, courseRating: 70.1, slopeRating: 121, par: 72, position, rated: true,
  });
  /** A new list every time it is drawn, as a refreshed page hands over. */
  const courses = (sets: string[]): VenueCourse[] => ["North", "South"].map((name) => ({ id: name, name, hasCard: true, pars: [], tees: sets.map((set, i) => tee(name, set, i + 1)) }));
  const draw = (sets = ["White", "Red"]) => phone.show(<VenuePrompt matchId="m1" holes={18} library={courses(sets)} aName="Ann Zz" bName="Ben Yy" />);
  const list = () => phone.find("the tees", (x) => x.nodeName === "SELECT");
  const type = (name: string) => phone.fire(phone.find("the course", (x) => x.nodeName === "INPUT" && /Start typing/.test(String(x.props.placeholder))), "onChange", { target: { value: name } });
  const choose = (id: string) => phone.fire(list(), "onChange", { target: { value: id } });

  it("stay chosen when the page is refreshed under them", () => {
    draw();
    type("North");
    expect(list().props.value, "CONTROL: the usual set to start with").toBe("North-White");
    choose("North-Red");
    draw();
    expect(list().props.value).toBe("North-Red");
  });

  it("taken off the course meanwhile, the usual set is chosen again: never a set that is not there", () => {
    draw();
    type("North");
    choose("North-Red");
    draw(["White"]);
    expect(list().props.value).toBe("North-White");
  });

  it("another set, typed by hand, stays chosen too", () => {
    draw();
    type("North");
    choose("");
    draw();
    expect(list().props.value).toBe("");
  });

  it("CONTROL: another course starts on its own usual set", () => {
    draw();
    type("North");
    choose("North-Red");
    type("South");
    expect(list().props.value).toBe("South-White");
  });
});

describe("approving every result shown", () => {
  const n = null;
  const all = Array.from({ length: VISIBLE_CAP + 1 }, (_, i): EntryMatch => ({
    id: `m${i}`, aId: `a${i}`, bId: `b${i}`, aName: "Ann Zz", bName: "Ben Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: `Match ${i + 1}`,
    holes: ["A", "A", "A", n], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
  }));
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const approve = async () => {
    phone.press(phone.button(/^\s*Approve \d+ shown results/));
    await settle();
  };

  it("its answer lost: the button comes back and says so, and pressed again it approves them", async () => {
    phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={all} venues={[]} format="Match Play" isStaff scoreInput="hole-results" />);
    phone.press(phone.button(/^Awaiting approval/));
    await approve();
    expect(club.asked, "CONTROL: it was asked").toBe(1);
    expect(phone.text()).toContain("No answer came back, so we cannot tell whether this went through.");
    club.lost = false;
    await approve();
    expect(phone.text()).toContain(`Approved ${all.length} results.`);
  });
});
