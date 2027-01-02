import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MouseEventHandler, ReactNode } from "react";

/** The club's side of the screen: every door knocked on, and what the next ones answer (an answer, or a throw). */
const club = vi.hoisted(() => ({ doors: [] as unknown[][], next: [] as (Record<string, unknown> | Error)[] }));

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/courses",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/components/RoomLink", () => ({
  default: (p: { href: string; children: ReactNode; onClick?: MouseEventHandler }) => <a href={p.href} onClick={p.onClick}>{p.children}</a>,
}));
// The look-up and the card reader are loaded by a press and have tests of their own: here each is the place it stands in.
vi.mock("next/dynamic", () => ({ default: () => () => <i data-panel="" /> }));
vi.mock("@/app/actions/courses", () => {
  const door = (name: string) => async (...sent: unknown[]) => {
    club.doors.push([name, ...sent]);
    const says = club.next.shift();
    if (says instanceof Error) throw says;
    return says ?? { ok: true };
  };
  const names = ["saveClubCourse", "deleteClubCourse", "setEventCourses", "setHomeCourse", "verifyCourseCard", "unverifyCourseCard", "checkCourseAgainstSource", "applySourceCard", "saveTee", "deleteTee", "searchCourseDirectory", "importCourseFromDirectory"];
  return Object.fromEntries(names.map((n) => [n, door(n)]));
});

import { CoursesRoom } from "@/components/club/CoursesRoom";
import { CourseLibrary, owedWord } from "@/components/CourseLibrary";
import { BLOCKED_LINE } from "@/components/room/Dock";
import { directorySourceUrl } from "@/lib/domain/course-directory";
import type { ClubCourse, ClubTee } from "@/lib/services/courses";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * THE COURSES ROOM (page 84), pressed as the secretary presses it: one line for a course, its presses only inside the open one, one
 * press at the foot. The rows are section 7 of the page; what could move under a finger is its section 6, which binds. The same list
 * with the room off is today's screen, and is asked for what it drew before.
 */
type Screen = Awaited<ReturnType<typeof pressable>>;
const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
const idOf = (name: string) => name.toLowerCase().replace(/\W+/g, "-");
const tee = (courseId: string): ClubTee => ({ id: `${courseId}-white`, courseId, name: "White", gender: "M", courseRating: 71.2, slopeRating: 128, par: 72, pars: null, position: 0, rated: true }) as ClubTee;
const course = (name: string, more: Partial<ClubCourse> = {}): ClubCourse => ({
  id: idOf(name), name, city: "zz Springfield", pars: PARS, yards: [], strokeIndex: SI, inEvent: false, hasCard: true, source: "manual", verified: false, verifiedBy: "", sourceUrl: "",
  distanceUnit: "yards", tees: [tee(idOf(name))], ...more,
} as ClubCourse);
const ASH = course("zz Ash Vale");
const HEATH = course("zz Heath Park");
const MOOR = course("zz Moor End", { verified: true, verifiedBy: "zz Wren" });
const THREE = [ASH, HEATH, MOOR];

type Given = Partial<Parameters<typeof CoursesRoom>[0]>;
const room = (more: Given = {}) => <CoursesRoom club="zz Heath" under={null} courses={THREE} canEdit {...more} />;

let on: Screen;
/** Twice: a press that threw asks the club before it says anything. */
const answered = async () => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
  await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
};
const draw = async (screen: Parameters<typeof pressable>[0]) => {
  on = await pressable(screen);
  Object.assign(Object.getPrototypeOf(on.box), { getBoundingClientRect: () => ({ top: 0 }) });
  await answered();
};
const press = async (n: Pressable) => {
  on.press(n);
  await answered();
};
const show = async (more: Given) => {
  on.show(room(more));
  await answered();
};
const there = (is: (n: Pressable) => boolean) => on.box.all().filter((n) => n.nodeType === 1 && is(n));
const said = (n: Pressable) => n.textContent.trim();
const buttons = (label: string, within: Pressable = on.box) => within.all().filter((n) => n.nodeName === "BUTTON" && said(n) === label);
const button = (label: string, within: Pressable = on.box) => {
  const found = buttons(label, within);
  if (found.length !== 1) throw new Error(`${found.length} of "${label}" on the screen`);
  return found[0];
};
const dock = () => on.find("the Dock", (n) => n.hasAttribute("data-dock"));
const lines = () => there((n) => n.hasAttribute("data-course-line"));
const lineOf = (name: string) => on.find(`${name}'s line`, (n) => n.hasAttribute("data-course-line") && n.textContent.includes(name));
const change = (name: string) => on.find(`Change ${name}`, (n) => n.getAttribute("aria-label") === `Change ${name}`);
const openCourse = () => on.find("the open course", (n) => n.props.className === "r-course-open");
const nameBox = () => on.find("the Course name box", (n) => n.nodeName === "INPUT" && n.props.id === "course-name");
const holeBoxes = () => there((n) => n.nodeName === "INPUT" && /, hole \d+$/.test(n.getAttribute("aria-label") ?? ""));
const type = (box: Pressable, words: string) => on.fire(box, "onChange", { target: { value: words } });
const doorsKnocked = () => club.doors.map((d) => d[0]);
const overASecond = () => act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS)));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  club.doors.length = 0;
  club.next.length = 0;
  // This page is not laid out: where a line stands and where the keyboard goes are asked in `e2e/courses-room-held.spec.ts`.
  vi.stubGlobal("scrollBy", () => {});
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
  theClubAnswers(ALL_WELL);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("one line for a course, and one press at the foot", () => {
  it("the card says the club, Courses and how many; a line says the town, the par and the tees, and holds one press", async () => {
    await draw(room());
    expect(there((n) => n.nodeName === "H1").map((n) => n.textContent)).toEqual(["Courses"]);
    expect(on.text()).toContain("3 courses");
    expect(lineOf("zz Heath Park").textContent).toContain("zz Springfield, par 72, 1 set of tees");
    expect(lines().map((l) => l.all().filter((n) => n.nodeName === "BUTTON").map(said))).toEqual([["Change"], ["Change"], ["Change"]]);
    expect(there((n) => n.hasAttribute("data-dock"))).toHaveLength(1);
    expect(button("Add a course", dock())).toBeDefined();
    // Nothing of a course is pressed from the list itself.
    for (const word of ["Verify card", "Edit the card", "Remove", "Check source"]) expect(buttons(word), word).toHaveLength(0);
  });

  it("row 11: one owed word, in the order of the work, and the next one once it is cured (Golf, ruling 8)", async () => {
    const owes = { pars: [] as number[], strokeIndex: [] as number[], tees: [] as ClubTee[], verified: false };
    expect(owedWord(owes)).toBe("No card yet");
    expect(owedWord({ ...owes, pars: PARS })).toBe("No stroke index yet");
    expect(owedWord({ ...owes, pars: PARS, strokeIndex: SI })).toBe("No tees yet");
    expect(owedWord({ ...owes, pars: PARS, strokeIndex: SI, tees: [tee("x")] })).toBe("Unverified");
    expect(owedWord({ pars: PARS, strokeIndex: SI, tees: [tee("x")], verified: true })).toBe("");
    await draw(room({ courses: [course("zz Bare", { pars: [], strokeIndex: [], tees: [], hasCard: false }), HEATH, MOOR] }));
    const owed = (name: string) => lineOf(name).all().filter((n) => n.hasAttribute("data-owed")).map(said);
    expect(owed("zz Bare")).toEqual(["No card yet"]);
    expect(owed("zz Heath Park")).toEqual(["Unverified"]);
    expect(owed("zz Moor End"), "nothing owed, nothing said").toEqual([]);
  });

  it("no courses: it says so, and the look-up is open under it with the other two ways", async () => {
    await draw(room({ courses: [] }));
    expect(on.text()).toContain("No courses yet.");
    expect(there((n) => n.hasAttribute("data-panel"))).toHaveLength(1);
    expect(button("Paste a card")).toBeDefined();
    expect(button("Type it in")).toBeDefined();
    expect(dock().all().filter((n) => n.nodeName === "BUTTON").map(said), "the look-up adds by its own line: the foot only closes it").toEqual(["Cancel"]);
  });
});

describe("what could move under a finger (section 6)", () => {
  it("row 1: Verify card tapped twice is verified once over, and the place it stood in then holds words, never Unverify", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    const verify = button("Verify card", openCourse());
    // Two taps before the screen has drawn anything between them.
    act(() => {
      (verify.props.onClick as () => void)();
      (verify.props.onClick as () => void)();
    });
    await answered();
    expect(doorsKnocked().filter((d) => d !== "verifyCourseCard"), "a second tap took the check off").toEqual([]);
    // The club's list comes back with the card verified.
    await show({ courses: [ASH, { ...HEATH, verified: true, verifiedBy: "zz Wren" }, MOOR] });
    const place = on.find("where Verify card stood", (n) => n.hasAttribute("data-verified"));
    expect(said(place)).toBe("Verified by you");
    expect(place.nodeName, "a press stands where Verify card was").not.toBe("BUTTON");
    const presses = on.find("the course's presses", (n) => n.props.className === "r-course-presses");
    expect(presses.all().filter((n) => n.nodeName === "BUTTON").map(said)).toEqual(["Edit the card"]);
    // Taking the check off is a press of its own, at the foot of the course, after Remove: nothing comes under Remove when it goes.
    const foot = on.find("the course's foot", (n) => n.props.className === "r-course-foot");
    expect(foot.all().filter((n) => n.nodeName === "BUTTON").map(said)).toEqual(["Remove", "Mark as unverified"]);
    await press(button("Mark as unverified"));
    expect(doorsKnocked().at(-1)).toBe("unverifyCourseCard");
  });

  it("today's screen: the same place holds Unverify once the card is verified, and a tap on it within a second takes no check off", async () => {
    const today = (courses: ClubCourse[]) => <CourseLibrary eventPick courses={courses} canEdit />;
    await draw(today([HEATH]));
    await press(button("Verify card"));
    expect(doorsKnocked()).toEqual(["verifyCourseCard"]);
    on.show(today([{ ...HEATH, verified: true, verifiedBy: "zz Wren" }]));
    await answered();
    await press(button("Unverify"));
    expect(doorsKnocked(), "the second tap took the check off").toEqual(["verifyCourseCard"]);
    expect(there((n) => n.hasAttribute("data-dock")), "today's screen has no Dock").toHaveLength(0);
  });

  it("row 2: the first of three removed keeps its line, Removed, with nothing to press; two remain where they stood", async () => {
    await draw(room());
    await press(change("zz Ash Vale"));
    await press(button("Remove", openCourse()));
    expect(doorsKnocked(), "one press removed a course without asking").toEqual([]);
    // Read first: the confirmation takes no tap as it comes up (PE 4, below).
    await overASecond();
    await press(button("Remove the course"));
    expect(club.doors).toEqual([["deleteClubCourse", ASH.id]]);
    await show({ courses: [HEATH, MOOR] });
    expect(lines().map((l) => l.all().filter((n) => n.nodeName === "B").map(said)[0])).toEqual(["zz Ash Vale", "zz Heath Park", "zz Moor End"]);
    expect(lineOf("zz Ash Vale").textContent).toContain("Removed");
    expect(lineOf("zz Ash Vale").all().filter((n) => n.nodeName === "BUTTON"), "the removed line takes a press").toHaveLength(0);
    expect(there((n) => n.props.className === "r-course-open"), "the removed course is still open").toHaveLength(0);
    expect(buttons("Remove"), "another Remove came up where the first stood").toHaveLength(0);
    expect(on.text()).toContain("2 courses");
    expect(club.doors).toHaveLength(1);
  });

  it("6.3: a course added is said by name in the foot, and comes in at its place once nothing is open", async () => {
    await draw(room());
    await press(button("Add a course", dock()));
    await press(button("Type it in"));
    type(nameBox(), "zz Birch Hill");
    await press(button("Add course", dock()));
    expect(doorsKnocked()).toEqual(["saveClubCourse"]);
    expect(dock().textContent).toContain("zz Birch Hill added.");
    await show({ courses: [ASH, course("zz Birch Hill"), HEATH, MOOR] });
    expect(lines().map((l) => l.all().filter((n) => n.nodeName === "B").map(said)[0])).toEqual(["zz Ash Vale", "zz Birch Hill", "zz Heath Park", "zz Moor End"]);
  });

  it("6.3: while a course is open the list stands still, and a course another desk adds comes in at the end until it is shut", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    await show({ courses: [ASH, course("zz Birch Hill"), HEATH, MOOR] });
    const names = () => lines().map((l) => l.all().filter((n) => n.nodeName === "B").map(said)[0]);
    expect(names()).toEqual(["zz Ash Vale", "zz Heath Park", "zz Moor End", "zz Birch Hill"]);
    await overASecond();
    await press(change("zz Heath Park"));
    expect(names()).toEqual(["zz Ash Vale", "zz Birch Hill", "zz Heath Park", "zz Moor End"]);
  });

  it("two taps on Change open the course and leave it open; a press a second later shuts it", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    await press(change("zz Heath Park"));
    expect(there((n) => n.props.className === "r-course-open"), "the second tap shut the course").toHaveLength(1);
    await overASecond();
    await press(change("zz Heath Park"));
    expect(there((n) => n.props.className === "r-course-open")).toHaveLength(0);
  });

  it("PE 5: a tap on another course's Change within a second of the last opens nothing; a second later it opens that course", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    // The list moved under the finger, and the second tap came down on the next line's Change.
    await press(change("zz Moor End"));
    const opened = () => ["zz Ash Vale", "zz Heath Park", "zz Moor End"].filter((name) => change(name).props["aria-expanded"] === true);
    expect(opened(), "the second tap opened a course nobody chose").toEqual(["zz Heath Park"]);
    await overASecond();
    await press(change("zz Moor End"));
    expect(opened()).toEqual(["zz Moor End"]);
  });

  it("PE 4: Remove tapped twice removes nothing, the confirmation having come up under the finger; asked again and read, it removes", async () => {
    await draw(room());
    await press(change("zz Ash Vale"));
    await press(button("Remove", openCourse()));
    // "Remove the course" has come up where Remove stood: the app's one hold (useSecondTap) lets no finger through, and the question stays.
    expect(button("Remove the course").props["aria-disabled"], "the second tap of the two would remove the course").toBe(true);
    expect(club.doors, "one press removed a course without asking").toEqual([]);
    await overASecond();
    expect(button("Remove the course").props["aria-disabled"], "the confirmation never takes a press").toBeUndefined();
    await press(button("Remove the course"));
    expect(club.doors).toEqual([["deleteClubCourse", ASH.id]]);
  });

  it("PE 1: tees being typed in a course are still there after another line is opened, and after Edit the card and its Cancel", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    await press(button("Add tees", openCourse()));
    /** The Name box of a set of tees being typed, wherever one is drawn. */
    const teeNames = () => there((n) => n.nodeName === "INPUT" && n.props.placeholder === "Blue");
    expect(teeNames(), "CONTROL: Add tees opened no boxes").toHaveLength(1);
    type(teeNames()[0], "zz Yellow");
    await overASecond();
    await press(change("zz Ash Vale"));
    expect(openCourse().textContent, "CONTROL: the other course did not open").toContain("Remove");
    expect(there((n) => n.nodeName === "TR" && n.props.hidden === true), "the line that was shut is still on the screen beside the open one").toHaveLength(1);
    expect(openCourse().all().filter((n) => teeNames().includes(n)), "the tees being typed are drawn in another course").toHaveLength(0);
    await overASecond();
    await press(change("zz Heath Park"));
    expect(openCourse().all().filter((n) => teeNames().includes(n)).map((b) => b.props.value), "the tees being typed were lost when another line opened").toEqual(["zz Yellow"]);
    // The card's form stands over the course's parts, and goes again.
    await press(button("Edit the card", openCourse()));
    expect(holeBoxes(), "CONTROL: the card's form did not open").toHaveLength(54);
    await press(button("Cancel", dock()));
    expect(openCourse().all().filter((n) => teeNames().includes(n)).map((b) => b.props.value), "the tees being typed were lost when the card's form opened").toEqual(["zz Yellow"]);
    expect(club.doors, "nothing was pressed that saves").toEqual([]);
  });

  it("PE 2: Add a course shuts the open course, so no card's form opens beside the look-up, where the foot has no Save", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    await press(button("Add a course", dock()));
    expect(there((n) => n.hasAttribute("data-panel")), "CONTROL: the look-up did not open").toHaveLength(1);
    expect(there((n) => n.props.className === "r-course-open"), "a course is still open beside the look-up: its Edit the card opens a form with no Save").toHaveLength(0);
    expect(there((n) => n.nodeName === "TR" && n.props.hidden === false), "a course's parts are in sight beside the look-up").toHaveLength(0);
    // Every form this screen can draw from here has its press in the foot.
    await press(button("Type it in"));
    expect(holeBoxes()).toHaveLength(54);
    expect(dock().all().filter((n) => n.nodeName === "BUTTON").map(said)).toEqual(["Cancel", "Add course"]);
  });

  it("PE 3: while the look-up or Paste a card is open no course opens and the home course takes no change, so nothing can be refused unsaid", async () => {
    await draw(room());
    const home = () => on.find("the home course box", (n) => n.nodeName === "INPUT" && String(n.props.id).endsWith("-course"));
    expect(home().props.disabled, "CONTROL: the home course takes no change with nothing open").toBe(false);
    await press(button("Add a course", dock()));
    await press(change("zz Heath Park"));
    expect(there((n) => n.props.className === "r-course-open"), "a course opened beside the look-up, where the foot says no refusal").toHaveLength(0);
    expect(dock().textContent).toContain("Press Cancel first.");
    expect(dock().textContent, "there is no line to save").not.toContain(BLOCKED_LINE);
    expect(home().props.disabled, "the home course can be changed beside the look-up, where the foot says no refusal").toBe(true);
    await press(button("Paste a card"));
    await press(change("zz Heath Park"));
    expect(there((n) => n.props.className === "r-course-open"), "a course opened beside Paste a card").toHaveLength(0);
    // Shut, a course opens again, and what it is refused is said in the foot (6.5).
    await press(button("Cancel", dock()));
    await press(change("zz Heath Park"));
    club.next.push({ ok: false, error: "zz A course with scores cannot be removed." });
    await press(button("Remove", openCourse()));
    await overASecond();
    await press(button("Remove the course"));
    expect(dock().textContent).toContain("zz A course with scores cannot be removed.");
  });

  it("PE 6: work left after a save, and what it left as it was, are both said over the foot's press", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    await press(button("Edit the card", openCourse()));
    club.next.push({ ok: true, notFinished: ["zz Spring Medal"], gamesMoved: ["zz The skins of zz Spring Medal are on the new card."] });
    await press(button("Save course", dock()));
    expect(dock().textContent).toContain("Press Save course again to finish it.");
    expect(dock().textContent, "what the save moved is not said where a person reads (the foot drops its line for a refusal)").toContain("zz The skins of zz Spring Medal are on the new card.");
  });

  it("PE 7: a course from the directory says what Check source does and where an unverified card came from; a reader is told who checked a card", async () => {
    const listed = { ...HEATH, source: "imported", sourceUrl: directorySourceUrl("zz-1") };
    await draw(room({ courses: [ASH, listed, MOOR] }));
    await press(change("zz Heath Park"));
    expect(openCourse().textContent).toContain("Check source asks the directory whether an imported card has changed. It never writes: you see what differs and decide.");
    expect(openCourse().textContent).toContain(`Imported from ${listed.sourceUrl}`);
    on.close();
    await draw(room({ canEdit: false }));
    await press(on.find("Open zz Moor End", (n) => n.getAttribute("aria-label") === "Open zz Moor End"));
    expect(openCourse().textContent).toContain("Card checked by zz Wren");
  });

  it("somebody who may not change courses, sent here for one course: its line is open to read, with no boxes and nothing at the foot", async () => {
    await draw(room({ canEdit: false, openCourseId: HEATH.id }));
    expect(openCourse().textContent).toContain(`Par ${PARS.join(" ")}`);
    expect(there((n) => n.nodeName === "INPUT"), "boxes with no press to save them").toHaveLength(0);
    expect(there((n) => n.hasAttribute("data-dock"))).toHaveLength(0);
  });

  it("6.4: the directory's answer opens under Check source, inside the course, and Remove is not drawn while it stands", async () => {
    const listed = { ...HEATH, source: "imported", sourceUrl: directorySourceUrl("zz-1") };
    await draw(room({ courses: [ASH, listed, MOOR] }));
    await press(change("zz Heath Park"));
    const check = buttons("Check source", openCourse());
    expect(check, "a course from the directory offers Check source (the fixture's sourceUrl is the directory's)").toHaveLength(1);
    club.next.push({ ok: true, confirmed: false, differences: [], compared: { pars: PARS, strokeIndex: SI }, shown: { pars: PARS, strokeIndex: SI } });
    await press(check[0]);
    expect(openCourse().textContent).toContain("what the directory says now");
    expect(buttons("Remove"), "Remove stands under the answer").toHaveLength(0);
    await press(button("Close", openCourse()));
    expect(buttons("Remove", openCourse())).toHaveLength(1);
  });

  it("6.5: what a press did is said in the foot, never over the list", async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    club.next.push({ ok: false, error: "zz You can no longer change this club's courses." });
    await press(button("Verify card", openCourse()));
    expect(dock().textContent).toContain("zz You can no longer change this club's courses.");
    const list = on.find("the list", (n) => n.nodeName === "TABLE" && String(n.props.className).includes("r-courses"));
    const before = on.box.all().indexOf(list);
    expect(on.box.all().findIndex((n) => n.nodeType === 3 && n.textContent.includes("zz You can no longer")), "the refusal is drawn over the list").toBeGreaterThan(before);
  });
});

describe("the card's form, with its press in the foot", () => {
  const openTheForm = async () => {
    await draw(room());
    await press(change("zz Heath Park"));
    await press(button("Edit the card", openCourse()));
  };

  it("Edit the card puts the form where the course's parts stood; the foot names the course and holds Save course and Cancel", async () => {
    await openTheForm();
    expect(openCourse().all()).toContain(nameBox());
    expect(holeBoxes()).toHaveLength(54);
    expect(dock().all().filter((n) => n.nodeName === "BUTTON").map(said)).toEqual(["Cancel", "Save course"]);
    expect(dock().textContent).toContain("zz Heath Park");
    expect(buttons("Save course").concat(buttons("Add course")), "the form keeps a filled press of its own").toHaveLength(1);
    await press(button("Cancel", dock()));
    expect(button("Edit the card", openCourse())).toBeDefined();
  });

  it("another course asked for over an open form is not opened, and the foot says why", async () => {
    await openTheForm();
    type(nameBox(), "zz Heath Park Old");
    await press(change("zz Ash Vale"));
    expect(dock().textContent).toContain(BLOCKED_LINE);
    expect(nameBox().props.value).toBe("zz Heath Park Old");
  });

  it("row 3: the answer to an edit is lost; it says so in the foot, keeps what was typed, and pressed again it is the same course", async () => {
    await openTheForm();
    type(nameBox(), "zz Heath Park Old");
    club.next.push(new TypeError("Failed to fetch"));
    await press(button("Save course", dock()));
    expect(dock().textContent).toContain("this may already have gone through");
    expect(nameBox().props.value).toBe("zz Heath Park Old");
    club.next.push({ ok: true, already: true });
    await press(button("Save course", dock()));
    expect(club.doors.map((d) => [d[0], (d[1] as { id?: string }).id])).toEqual([["saveClubCourse", HEATH.id], ["saveClubCourse", HEATH.id]]);
    expect(there((n) => n.nodeName === "INPUT" && n.props.id === "course-name"), "the form is still open after the save").toHaveLength(0);
  });

  it("row 3, a new course: a lost answer does not say Not added; it says to look at the list first", async () => {
    await draw(room());
    await press(button("Add a course", dock()));
    await press(button("Type it in"));
    type(nameBox(), "zz Birch Hill");
    club.next.push(new TypeError("Failed to fetch"));
    await press(button("Add course", dock()));
    expect(dock().textContent).toContain("We cannot tell whether it was added. Look at the list before you press again.");
    expect(nameBox().props.value).toBe("zz Birch Hill");
  });

  it("row 4: a stroke index used twice is refused in the foot, and all 54 boxes keep what they held", async () => {
    await openTheForm();
    const index = (hole: number) => on.find(`stroke index ${hole}`, (n) => n.getAttribute("aria-label") === `Stroke index, hole ${hole}`);
    type(index(2), "6");
    const typed = holeBoxes().map((b) => b.props.value);
    club.next.push({ ok: false, error: "Stroke indexes must use each number 1–18 exactly once." });
    await press(button("Save course", dock()));
    expect(dock().textContent).toContain("Stroke indexes must use each number 1–18 exactly once.");
    expect(there((n) => n.props.role === "alert" && openCourse().all().includes(n)), "the refusal is said in the form too").toHaveLength(0);
    expect(holeBoxes().map((b) => b.props.value)).toEqual(typed);
    expect(index(2).props.value).toBe("6");
  });

  it("row 5: a course with scores asks its question in the card with its three answers, and the foot has no press until it is answered", async () => {
    await openTheForm();
    const par = on.find("par 1", (n) => n.getAttribute("aria-label") === "Par, hole 1");
    type(par, "5");
    club.next.push({ ok: false, needsConfirm: true, cards: 1, rescores: ["zz Spring Medal"], stays: [] });
    await press(button("Save course", dock()));
    expect(openCourse().textContent).toContain("1 card has already been scored on this course.");
    const answers = ["Keep those results as they were", "Re-score them on the new card", "Cancel"];
    for (const a of answers) expect(buttons(a, openCourse()), a).toHaveLength(1);
    expect(dock().all().filter((n) => n.nodeName === "BUTTON"), "the foot holds a press beside the question").toHaveLength(0);
    expect(dock().textContent).toContain("Answer the question first.");
    await press(button("Keep those results as they were", openCourse()));
    expect((club.doors.at(-1)![1] as { played?: string }).played).toBe("keep-history");
  });
});

describe("somebody who may not change the club's courses", () => {
  it("row 8: a line opens to read the card and the tees, and nothing on the screen is a press that changes one", async () => {
    await draw(room({ canEdit: false }));
    expect(there((n) => n.hasAttribute("data-dock")), "no press at the foot").toHaveLength(0);
    await press(on.find("Open zz Heath Park", (n) => n.getAttribute("aria-label") === "Open zz Heath Park"));
    expect(openCourse().textContent).toContain(`Par ${PARS.join(" ")}`);
    expect(openCourse().textContent).toContain(`Stroke index ${SI.join(" ")}`);
    expect(openCourse().textContent).toContain("White");
    const pressed = there((n) => n.nodeName === "BUTTON").map(said);
    for (const word of ["Edit the card", "Verify card", "Remove", "Check source", "Add a course", "Add tees", "Change"]) expect(pressed, word).not.toContain(word);
    expect(club.doors).toEqual([]);
  });
});
