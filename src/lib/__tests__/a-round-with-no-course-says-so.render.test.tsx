import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("@/app/actions/courses", () => ({ chooseCoursePlayed: async () => ({ ok: true, said: "" }) }));

import { BoardWaits } from "@/components/BoardWaits";
import { CourseChosenNote } from "@/components/CourseChosenNote";
import { RoundNeedsCourse, type RoundNeedingCourse } from "@/components/entry/RoundNeedsCourse";
import { ChoosePlayedCourse } from "@/components/rounds/ChoosePlayedCourse";
import type { CourseToChoose } from "@/lib/services/round-course-put-right";

/**
 * A ROUND WITH NO COURSE, AS EACH SCREEN DRAWS IT (the golf ruling, 19 Dec 2026). Who is told, what they are told, and where the
 * press beside it leads. What a press does is the rows tests' and `e2e/a-round-with-no-course.spec.ts`.
 */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("on Score entry", () => {
  const unscored: RoundNeedingCourse = { stageId: "s2", round: "Round 2", scored: false, gross: false };
  const draw = (needs: RoundNeedingCourse | null, isStaff: boolean) => renderToStaticMarkup(<RoundNeedsCourse needs={needs} isStaff={isStaff} />);

  it("before the first score, staff are told what to do and are one press from that round", () => {
    const html = draw(unscored, true);
    expect(text(html)).toBe("Round 2 has no course yet, so scores can't go in. Choose its course on Rounds & formats first. Choose Round 2's course".replace(/&/g, "&amp;"));
    expect(html).toContain('href="/stages?round=s2"');
  });

  it("a player is told who can, to keep his scores, and is given no press that would refuse him", () => {
    const html = draw(unscored, false);
    expect(text(html)).toBe("Scores can't go in yet, because no course has been chosen for Round 2. Ask the organizer to choose it. Write your scores down until then.");
    expect(html).not.toContain("<a ");
  });

  it("once it has scores, only staff are told, and the press leads to where it is put right", () => {
    const scored = { ...unscored, scored: true };
    expect(draw(scored, false)).toBe("");
    expect(draw(scored, true)).toContain('href="/stages#played-course-s2"');
    expect(text(draw(scored, true))).toContain("Round 2 was scored with no course chosen, so its handicap strokes may be wrong.");
    expect(text(draw({ ...scored, gross: true }, true))).toContain("Round 2 was scored with no course chosen. Choose the course it was played on.");
  });

  /** It has its course, and that course has no card its format can be scored on (golf ruling, 24 Dec 2026, thirteenth sheet, 3a). */
  it("a course with no card to score on: each is told what he can do, and only whoever keeps the library is given the way there", () => {
    const LACKS = "zz links has no course card with par and stroke index";
    const card = { ...unscored, card: { course: "zz links", library: "/event#courses" } };
    const staff = draw(card, true);
    expect(text(staff)).toBe(`Round 2 can't take scores yet: ${LACKS}. Add the card in the course library on Event details first. Open the course library`);
    expect(staff).toContain('href="/event#courses"');
    const assistant = draw({ ...card, card: { course: "zz links", library: null } }, true);
    expect(text(assistant).replace(/&gt;/g, ">")).toBe(`Round 2 can't take scores yet: ${LACKS}. Ask an Organizer to add its card in Event details → Courses first.`);
    expect(assistant).not.toContain("<a ");
    const player = draw(card, false);
    expect(text(player)).toBe(`Scores can't go in yet, because ${LACKS} for Round 2. Ask the organizer to add it. Write your scores down until then.`);
    expect(player).not.toContain("<a ");
  });

  it("a round with its course is not mentioned", () => {
    expect(draw(null, true)).toBe("");
  });
});

describe("on Rounds and formats", () => {
  const round: CourseToChoose = {
    stageId: "s1",
    round: "Round 1",
    said: "Round 1 was scored with no course chosen.",
    blocked: null,
    courses: [
      { id: "c1", name: "zz Ardmore", tees: [{ id: "t1", name: "White" }, { id: "t2", name: "Red" }] },
      { id: "c2", name: "zz Brae", tees: [] },
    ],
  };
  const draw = (rounds: CourseToChoose[]) => renderToStaticMarkup(<ChoosePlayedCourse rounds={rounds} />);

  it("offers each course with each of its sets, as one choice, where the links from the other screens land", () => {
    const html = draw([round]);
    expect(html).toContain('id="played-course-s1"');
    const options = [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);
    expect(options).toEqual(["Choose the course and tees", "zz Ardmore, White tees", "zz Ardmore, Red tees", "zz Brae (no tee ratings yet)"]);
    expect(html, "nothing is chosen for her").toMatch(/<button[^>]*disabled[^>]*>See what changes/);
  });

  it("a round that must be opened first says so instead, with nothing to press", () => {
    const html = draw([{ ...round, blocked: "Round 1 is closed." }]);
    expect(text(html)).toContain("Round 1 is closed.");
    expect(html).not.toContain("<select");
    expect(html).not.toContain("<button");
  });

  it("with every round's course chosen there is nothing on the screen", () => {
    expect(draw([])).toBe("");
  });
});

describe("on a board", () => {
  it("the words stand on their own, found by their own mark and with no table under them", () => {
    const words = "Round 1's points can't be worked out yet: zz links has no stroke index on its card. The scores entered are kept.";
    const html = renderToStaticMarkup(<BoardWaits words={words} />);
    expect(text(html)).toBe(words);
    expect(html).toContain("data-board-waits");
    expect(html).not.toContain("<table");
  });
});

describe("on a player's card", () => {
  it("says what moved, line by line, and draws nothing when nothing did", () => {
    expect(text(renderToStaticMarkup(<CourseChosenNote lines={["One.", "Two."]} />))).toBe("One. Two.");
    expect(renderToStaticMarkup(<CourseChosenNote lines={[]} />)).toBe("");
  });
});
