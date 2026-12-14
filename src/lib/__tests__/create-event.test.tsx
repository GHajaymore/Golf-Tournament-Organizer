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

import { CreateEvent } from "@/components/create/CreateEvent";
import type { CreateContext } from "@/lib/domain/create-context";
import { createCourse } from "@/lib/domain/create-answers";
import { unnamedControls } from "./unnamed-controls";

const course = (id: string, name: string) => createCourse({ id, name, standingTeeId: null, tees: [] });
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

describe("the one create: three questions, each already answered", () => {
  it("asks what, when and where, in that order, and every control is named", () => {
    const html = draw();
    const at = ["What are you running?", "When is it?", "Where is it played?"].map((q) => html.indexOf(q));
    expect(at.every((i) => i > 0), "a question is missing").toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(unnamedControls(html)).toEqual([]);
  });

  it("has the usual kind chosen, the next Saturday proposed, and a name filled in", () => {
    const html = draw();
    expect(html).toMatch(/aria-pressed="true"[^>]*>Tournament</);
    // 2 Dec 2026 is a Wednesday: the Saturday is the 5th.
    expect(html).toContain('value="2026-12-05"');
    expect(html).toContain('value="Saturday Stroke Play"');
    expect(html).toMatch(/Create tournament </);
  });

  it("says what it set for you, from the draft", () => {
    const html = draw();
    expect(html).toContain("Set for you:");
    expect(html).toContain("One round of stroke play, 18 holes");
    expect(html).toContain("A draft: nothing is published and nobody is invited");
  });

  it("the course is the home course, already chosen; with none it reads Default · to be confirmed, with nothing to press", () => {
    expect(draw()).toContain("Larchmere Links");
    const none = draw({ contexts: [ctx({ home: null })] });
    expect(none).toContain("Default · to be confirmed");
    expect(none).toContain("Course to be confirmed");
    // The button is live: zero presses to continue.
    expect(none).not.toMatch(/<button[^>]*disabled[^>]*>Create tournament/);
  });

  it("offers no 'More' while there is no other answer to give, and gives it once there is", () => {
    expect(draw({ whereAnswers: ["one"] })).not.toMatch(/>More</);
    expect(draw()).toMatch(/aria-expanded="false"[^>]*>More</);
    // "Two or more courses" is only offered where the club has two: a club with one has nothing to choose from.
    const one = draw({ contexts: [ctx({ courses: [course("c1", "Larchmere Links")] })], whereAnswers: ["one", "several"] });
    expect(one).not.toMatch(/>More</);
  });

  it("says who keeps the card, and says nothing it has not been told to keep", () => {
    expect(draw()).toContain("Who keeps the card: One scorer per group");
  });

  it("uses the club's country's words for the kinds", () => {
    expect(draw({ contexts: [ctx({ register: "us" })] })).not.toContain("Roll-up");
    expect(draw({ contexts: [ctx({ register: "uk" })] })).toContain("Roll-up");
  });

  it("asks who it is for only when the person runs more than one outfit", () => {
    expect(draw()).not.toContain("Who is this for?");
    expect(draw({ contexts: [ctx(), ctx({ organizationId: "o2", name: "Another" })] })).toContain("Who is this for?");
  });

  it("asks the club's name wherever it is owed, and only while it is still a question", () => {
    expect(draw({ door: "gate", first: true })).toContain("running this?");
    expect(draw({ door: "gate", first: true })).toContain("run it under your own name");
    expect(draw({ door: "gate", first: true, organizationNamed: true })).not.toContain("running this");
    // Every door asks it where it is owed (one rule), and none where the name is already a chosen one.
    expect(draw({ door: "events", first: true })).toContain("running this?");
    expect(draw({ door: "new", first: true })).toContain("running this?");
    expect(draw({ door: "events", first: true, organizationNamed: true })).not.toContain("running this");
    expect(draw({ door: "new", organizationNamed: true })).not.toContain("running this");
  });

  it("when the gate waits on the club's name the button waits, and the screen says why", () => {
    const html = draw({ door: "gate", first: true, clubSteps: [{ key: "profile", title: "Name your club", href: "/organization" }] });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Create tournament/);
    expect(html).toContain("is set once, for every tournament");
  });

  it("a step with its own screen is a link, never a dead end", () => {
    const html = draw({ door: "gate", clubSteps: [{ key: "course", title: "Add your course", href: "/courses" }] });
    expect(html).toContain('href="/courses"');
    expect(html).toContain("Add your course");
  });

  it("says what the plan keeps before anything is made, where it keeps less than everything", () => {
    expect(draw({ contexts: [ctx({ plan: "free", termsApply: true })] })).toMatch(/On the [A-Za-z]+ plan:/);
    expect(draw({ contexts: [ctx({ plan: "club" })] })).not.toContain("On the ");
  });

  it("carries earlier asks to join a club across a reload", () => {
    const html = draw({ door: "gate", asks: [{ status: "pending", outfit: "Heath Society", asked: "3 hours ago" }] });
    expect(html).toContain("Heath Society");
    expect(html).toContain("3 hours ago");
  });
});
