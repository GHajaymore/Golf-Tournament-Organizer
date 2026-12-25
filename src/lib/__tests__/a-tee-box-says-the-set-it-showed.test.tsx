import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every tee press, in order, and the answers waiting for them: none waiting is yes; "lost" went, and its answer never came. */
type Answer = { ok: boolean; error?: string; changed?: Record<string, unknown> };
const club = vi.hoisted(() => {
  const sent: unknown[][] = [];
  const answers: (Answer | "lost")[] = [];
  const door = async (...args: unknown[]): Promise<Answer> => {
    sent.push(args);
    const answer = answers.shift() ?? { ok: true };
    if (answer === "lost") throw new TypeError("Failed to fetch");
    return answer;
  };
  return { sent, answers, door };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/groups",
  redirect: () => {},
  notFound: () => {},
  unstable_rethrow: () => {},
  unstable_isUnrecognizedActionError: () => false,
}));
vi.mock("@/app/actions/courses", () => ({ setFlightTee: club.door }));
vi.mock("@/app/actions/standard-tees", () => ({ setStandingTees: club.door }));

import { FlightTeeSelect } from "@/components/FlightTeeSelect";
import { StandingTeesForm } from "@/components/courses/StandingTeesForm";
import { seenAll } from "./a-press-says-what-it-saw";
import { byLabel, draw, settled, the, typeInto, type Screen } from "./untouched-money-box-harness";
import type { Pressable } from "./pressable";

/**
 * A TEE BOX SAYS THE SET IT SHOWED, AND SHOWS THE SET HELD ONCE IT IS REFUSED (slot 17 of the launch order; the Golf Product Lead's
 * ruling of 23 Dec 2026, "The tee doors and what the screen showed"). Hard cases written before the build, by the Test Engineer, not
 * the builder. What the club does with the press is `a-tee-press-is-judged-against-the-set-it-showed.audit.test.ts`; that every OTHER
 * caller says what it showed is `every-caller-of-a-seen-door-says-what-it-saw.test.ts`, which reads all seven.
 *
 * Two boxes that save as they are chosen: a flight's tees (Flights the app drew) and a course's standard tees (Courses).
 *
 *   TB-1  no set shown, Yellow chosen: the press carries Yellow, and says it showed none
 *   TB-2  the captain's Red is redrawn on the page: the box shows Red. A flight's box keeps the set it was FIRST drawn with, so it goes
 *         on showing none while the club, and the page around it, say Red (the standard tees' box already follows: a control there)
 *   TB-3  refused over the captain's Red: the sentence is on the screen, the box shows Red, and Yellow again says it showed Red
 *   TB-4  Yellow lost, Blue chosen: the press says it showed Yellow and none, newest first
 *   TB-C  CONTROL, green today: what is chosen is what is sent, and a refusal's words are on the screen
 *
 *   npx vitest run a-tee-box-says-the-set-it-showed
 */
const TEES = [
  { id: "white", name: "White", courseRating: 70.1, slopeRating: 125 },
  { id: "yellow", name: "Yellow", courseRating: 69.2, slopeRating: 121 },
  { id: "red", name: "Red", courseRating: 68.4, slopeRating: 118 },
  { id: "blue", name: "Blue", courseRating: 73.5, slopeRating: 139 },
];
const flight = (teeId: string | null) => <FlightTeeSelect groupId="b" label="zz Flight B" teeId={teeId} tees={TEES} defaultTeeName="White (round's)" teesDoor={null} />;
const standard = (teeId: string | null) => (
  <StandingTeesForm canEdit course={{ id: "ardmore", name: "zz Ardmore", standingTeeId: teeId, tees: TEES.map((t) => ({ ...t, courseId: "ardmore", gender: "any" })) }} />
);
const SAID = (what: string) => `Somebody chose Red ${what} since this page was opened, so your choice was not saved. Choose again if Red is wrong.`;
const BOXES = [
  { name: "a flight's tees (`FlightTeeSelect`)", element: flight, box: (s: Screen) => byLabel(s, "Tees for zz Flight B"), refusal: SAID("for zz Flight B") },
  { name: "a course's standard tees (`StandingTeesForm`)", element: standard, box: (s: Screen) => the(s, "the tees box", (n) => n.nodeName === "SELECT"), refusal: SAID("as zz Ardmore's standard tees") },
];

let screen: Screen | undefined;
beforeEach(() => {
  club.sent.length = 0;
  club.answers.length = 0;
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  screen?.close();
  screen = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const choose = async (box: Pressable, teeId: string) => {
  await typeInto(box, teeId);
  await settled();
  await settled();
};
/** The set a box shows: "" is none. */
const shows = (box: Pressable) => box.props.value;

for (const b of BOXES) {
  describe(b.name, () => {
    it("TB-1 no set shown, Yellow chosen: the press says it showed none", async () => {
      screen = await draw(b.element(null));
      await choose(b.box(screen), "yellow");
      expect(club.sent.map((a) => a[1])).toEqual(["yellow"]);
      expect(seenAll(club.sent[0], "teeId"), "the press says nothing of the set its box showed").toEqual([null]);
    });

    it("TB-2 the captain's Red is redrawn on the page: the box shows Red", async () => {
      screen = await draw(b.element(null));
      screen.show(b.element("red"));
      await settled();
      expect(shows(b.box(screen)), "the box goes on showing the set it was first drawn with").toBe("red");
    });

    it("TB-3 refused over the captain's Red: said, the box shows Red, and Yellow chosen again says it showed Red", async () => {
      club.answers.push({ ok: false, error: b.refusal, changed: { teeId: "red" } });
      screen = await draw(b.element(null));
      await choose(b.box(screen), "yellow");
      // The refusal draws the page again with the set held, as every refusal of this kind does.
      screen.show(b.element("red"));
      await settled();
      expect(screen.text()).toContain(b.refusal);
      expect(shows(b.box(screen)), "refused over Red, and the box does not show it").toBe("red");
      await choose(b.box(screen), "yellow");
      expect(club.sent.map((a) => a[1])).toEqual(["yellow", "yellow"]);
      expect(seenAll(club.sent[1], "teeId"), "chosen again over the set the refusal named, and the press does not say so").toEqual(["red"]);
    });

    it("TB-4 Yellow was sent and its answer lost, then Blue chosen: the press says it showed Yellow and none, the newest first", async () => {
      club.answers.push("lost");
      screen = await draw(b.element(null));
      await choose(b.box(screen), "yellow");
      await choose(b.box(screen), "blue");
      expect(club.sent.map((a) => a[1])).toEqual(["yellow", "blue"]);
      expect(seenAll(club.sent[1], "teeId")).toEqual(["yellow", null]);
    });

    it("TB-C CONTROL what is chosen is sent, and a refusal's words are on the screen", async () => {
      club.answers.push({ ok: true }, { ok: false, error: "zz not now" });
      screen = await draw(b.element("red"));
      await choose(b.box(screen), "blue");
      await choose(b.box(screen), "");
      expect(club.sent.map((a) => a[1]), "no set is sent as null").toEqual(["blue", null]);
      expect(screen.text()).toContain("zz not now");
    });
  });
}
