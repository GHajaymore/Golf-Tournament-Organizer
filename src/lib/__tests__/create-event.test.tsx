import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));

// Server actions stand in as no-ops, as in render.test.tsx: the component only holds references until something is clicked.
function actionModule() {
  return new Proxy(
    {},
    { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/join", actionModule);
vi.mock("@/app/actions/auth", actionModule);

import { CreateEvent } from "@/components/create/CreateEvent";
import type { CreateContext } from "@/lib/domain/create-context";
import { createCourse } from "@/lib/domain/create-answers";
import { unnamedControls } from "./unnamed-controls";

const tee = (id: string, name: string, gender: string, courseRating: number, slopeRating: number) => ({ id, courseId: "c1", name, gender, courseRating, slopeRating });
const TEES = [tee("blue", "Blue", "men", 73.5, 135), tee("white", "White", "any", 71, 128), tee("red", "Red", "women", 70.1, 121)];
const course = (id: string, name: string, standingTeeId: string | null = "white", tees = TEES) => createCourse({ id, name, standingTeeId, tees });
const ctx = (over: Partial<CreateContext> = {}): CreateContext => ({
  organizationId: "o1",
  name: "A Club",
  today: "2026-12-02",
  locale: "en-US",
  register: "us",
  home: course("c1", "Larchmere Links"),
  courses: [course("c1", "Larchmere Links"), course("c2", "Hollins Moss")],
  plan: "club",
  termsApply: true,
  ...over,
});
const draw = (props: Partial<Parameters<typeof CreateEvent>[0]> = {}) =>
  renderToStaticMarkup(<CreateEvent door="events" contexts={[ctx()]} {...props} />);
/** The words a person reads, tags aside. */
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'");
const rowOf = (html: string, id: string) => {
  const at = html.indexOf(`data-setup-row="${id}"`);
  expect(at, `the ${id} row is missing`).toBeGreaterThan(0);
  return words(html.slice(at, html.indexOf("data-setup-row=", at + 10) > 0 ? html.indexOf("data-setup-row=", at + 10) : undefined));
};

describe("the create: one card of four lines, each already answered with its source", () => {
  it("draws What, When, Where and Tees in that order, and every control is named", () => {
    const html = draw();
    const at = ["what", "when", "where", "tees"].map((id) => html.indexOf(`data-setup-row="${id}"`));
    expect(at.every((i) => i > 0), "a line is missing").toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(unnamedControls(html)).toEqual([]);
    expect(html).toContain('data-look="card"');
  });

  it("answers each line and says where the answer came from", () => {
    const html = draw();
    expect(rowOf(html, "what")).toContain("One round of stroke play");
    expect(rowOf(html, "what")).toContain("The standard one-day event");
    // 2 Dec 2026 is a Wednesday: the Saturday is the 5th, and entries close the day before.
    expect(rowOf(html, "when")).toContain("Dec 5");
    expect(rowOf(html, "when")).toContain("The next Saturday");
    expect(rowOf(html, "where")).toContain("Larchmere Links");
    expect(rowOf(html, "where")).toContain("Your home course");
    expect(rowOf(html, "tees")).toContain("White");
  });

  it("has one button, the Create, and the one line over it", () => {
    const html = draw();
    expect(html.match(/class="c-primary"/g) ?? []).toHaveLength(1);
    expect(html).toMatch(/Create tournament/);
    expect(words(html)).toContain("Players see nothing until you publish.");
    expect(words(html)).not.toContain("Set for you");
    expect(html).not.toContain("aria-pressed");
  });

  it("with no home course the Where reads Decide later and nothing is pressed to continue", () => {
    const html = draw({ contexts: [ctx({ home: null })] });
    expect(rowOf(html, "where")).toContain("Decide later");
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Create tournament/);
  });

  it("a Change on each line, and on the Tees only when there is something to choose", () => {
    const html = draw();
    for (const label of ["What", "When", "Where", "Tees"]) expect(html, label).toContain(`aria-label="Change ${label}"`);
    const none = draw({ contexts: [ctx({ home: null })] });
    expect(none).not.toContain('aria-label="Change Tees"');
  });

  it("asks the tees, lit, when the club never said which, with Decide later last and one question left", () => {
    const html = draw({ contexts: [ctx({ home: course("c1", "Larchmere Links", null) })] });
    const tees = rowOf(html, "tees");
    expect(tees).toContain("Which tees do your men play from?");
    expect(tees).toContain("Decide later");
    expect(tees.indexOf("Decide later")).toBeGreaterThan(tees.indexOf("White"));
    expect(tees).toContain("Red");
    expect(words(html)).toContain("One question left: the tees.");
    expect(html).toMatch(/data-row-state="asks"|data-row-state="needed"/);
  });

  it("a course with no usable set says it is not chosen and sends the person to Courses", () => {
    const html = draw({ contexts: [ctx({ home: course("c1", "Larchmere Links", null, [tee("g", "Green", "any", 0, 0)]) })] });
    expect(rowOf(html, "tees")).toContain("Not chosen yet");
    expect(html).toContain('href="/courses"');
  });

  it("two courses in the club offer 'Two or more courses'; one course does not", () => {
    expect(draw()).toContain("Two or more courses");
    const one = draw({ contexts: [ctx({ courses: [course("c1", "Larchmere Links")] })] });
    expect(one).not.toContain("Two or more courses");
  });

  it("uses the club's country's words for the button", () => {
    expect(draw({ contexts: [ctx({ register: "us" })] })).not.toContain("Roll-up");
    expect(words(draw({ contexts: [ctx({ register: "uk" })] }))).toMatch(/Create [a-z]+/);
  });

  it("asks who it is for only when the person runs more than one outfit", () => {
    expect(draw()).not.toContain("Who is this for?");
    expect(draw({ contexts: [ctx(), ctx({ organizationId: "o2", name: "Another" })] })).toContain("Who is this for?");
  });

  it("asks the club's name wherever it is owed, and only while it is still a question", () => {
    expect(draw({ door: "gate", first: true })).toContain("running this?");
    expect(draw({ door: "gate", first: true, organizationNamed: true })).not.toContain("running this");
    expect(draw({ door: "events", first: true })).toContain("running this?");
    expect(draw({ door: "new", first: true })).toContain("running this?");
    expect(draw({ door: "events", first: true, organizationNamed: true })).not.toContain("running this");
    expect(draw({ door: "new", organizationNamed: true })).not.toContain("running this");
  });

  it("when the club's setup waits, the button is still pressable: it says why where it was pressed", () => {
    const html = draw({ door: "gate", first: true, clubSteps: [{ key: "profile", title: "Name your club", href: "/organization" }] });
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Create tournament/);
  });

  it("says what the plan keeps in one line under the four, where it keeps less than everything", () => {
    const free = draw({ contexts: [ctx({ plan: "free", termsApply: true })] });
    expect(free).toContain("data-plan-keeps");
    expect(free).toMatch(/On the [A-Za-z]+ plan:/);
    expect(draw({ contexts: [ctx({ plan: "club" })] })).not.toContain("data-plan-keeps");
  });

  it("carries earlier asks to join a club across a reload", () => {
    const html = draw({ door: "gate", asks: [{ status: "pending", outfit: "Heath Society", asked: "3 hours ago" }] });
    expect(html).toContain("Heath Society");
    expect(html).toContain("3 hours ago");
  });
});

describe("the plan's limit is said before any box", () => {
  const limit = { planName: "Free", max: 1, running: { id: "e1", name: "Zz Spring Medal", state: "Not published yet" } };
  const html = draw({ contexts: [ctx({ limit })] });

  it("draws the limit and no form: no rows of the create, no name box", () => {
    expect(words(html)).toContain("One event at a time");
    expect(words(html)).toContain("Free plan");
    expect(html).not.toContain('data-setup-row="what"');
    expect(html).not.toContain("First day");
  });

  it("names what is running, what does not count, and where the plans are", () => {
    expect(rowOf(html, "running")).toContain("Zz Spring Medal");
    expect(rowOf(html, "not-counted")).toContain("A knockout, or a league over weeks");
    expect(html).toContain('href="/organization#plan"');
  });

  it("has one button, which opens the event in the way", () => {
    expect(html.match(/class="c-primary"/g) ?? []).toHaveLength(1);
    expect(words(html)).toContain("Open Zz Spring Medal");
  });
});
