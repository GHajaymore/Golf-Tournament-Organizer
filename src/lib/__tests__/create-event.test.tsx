import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** What the server answers a create with, what it was sent, and whether the page was read again. */
const server = vi.hoisted(() => ({ answer: { ok: true } as Record<string, unknown>, sent: [] as unknown[], refreshed: 0 }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: () => void (server.refreshed += 1) }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));

// A mounted next/link asks for `self`, which a test has not: the same anchor, with its href.
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));

// Server actions stand in as no-ops, as in render.test.tsx: the component only holds references until something is clicked.
function actionModule() {
  return new Proxy(
    {},
    {
      get: (_t, key) => (typeof key === "string" && key !== "then" ? async (x: unknown) => (server.sent.push(x), server.answer) : undefined),
      // Asked by the test runner when an action is pressed: without it, "no such export".
      has: (_t, key) => typeof key === "string" && key !== "then",
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/join", actionModule);
vi.mock("@/app/actions/auth", actionModule);

import { CreateEvent } from "@/components/create/CreateEvent";
import { CreateEvent as HomesCreateEvent } from "@/components/create/CreateEventLazy";
import { CreateGround } from "@/components/create/CreateGround";
import { EventSwitcher } from "@/components/EventSwitcher";
import { CreateFirstTournament } from "@/components/CreateFirstTournament";
import type { CreateContext } from "@/lib/domain/create-context";
import { createCourse } from "@/lib/domain/create-answers";
import { cardCss, themeCss, DEFAULT_CLUB_THEME } from "@/lib/themes";
import { drawn as drawnWhole } from "./drawn";
import { act, pressable } from "./pressable";
import { readSource, stripComments } from "./source";
import { declarationsOf } from "./token-contrast";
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
    // Who plays what, and where it came from: the same policy the event is stored with.
    expect(rowOf(html, "tees")).toContain("|White for men, Red for women|");
    expect(rowOf(html, "tees")).toContain("|Your standard for this course|");
  });

  it("the name is the page's h1 on /new, and an h2 on Events, Home and the picker, which have one", () => {
    expect(draw({ door: "new" })).toContain('<h1 class="c-title">');
    const events = draw({ door: "events" });
    expect(events).toContain('<h2 class="c-title">');
    expect(events).not.toContain("<h1");
    // Home has an h1 of its own as well: the open tournament's.
    const home = draw({ door: "home" });
    expect(home).toContain('<h2 class="c-title">');
    expect(home).not.toContain("<h1");
    // And so has the picker: its greeting, whether or not the club is at its limit.
    for (const contexts of [[ctx()], [ctx({ limit: { planName: "Free", max: 1, long: true, running: { id: "zz-1", name: "Zz Spring Medal", state: "Not published yet" } } })]]) {
      const gate = draw({ door: "gate", first: true, contexts });
      expect(gate).toContain('<h2 class="c-title">');
      expect(gate).not.toContain("<h1");
    }
  });

  it("has one button, the Create, and the one line over it", () => {
    const html = draw();
    expect(html.match(/class="c-primary"/g) ?? []).toHaveLength(1);
    expect(html).toMatch(/Create tournament/);
    expect(words(html)).toContain("Players see nothing until you publish.");
    expect(words(html)).not.toContain("Set for you");
    expect(html).not.toContain("aria-pressed");
  });

  it("Home's comes in a file of its own, and the server draws the same form word for word: nothing appears late or jumps", async () => {
    // The server's drawing waits on the real clock.
    vi.useRealTimers();
    const html = await drawnWhole(<HomesCreateEvent door="home" contexts={[ctx()]} />);
    expect(html).toContain('data-create-event="home"');
    expect(html, "not live until the page has it").toContain('data-create-live="false"');
    expect(words(html)).toBe(words(draw({ door: "home" })));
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
    // Told to add the course first, with the way to it.
    expect(none).toMatch(/<a(?=[^>]*class="r-press")(?=[^>]*href="\/courses")(?![^>]*aria-label)[^>]*>Add course<\/a>/);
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

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
// Create stands where a line's Save stood a moment ago, and takes nothing for a second: `press` waits it out on this clock.
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => {
  drawn?.close();
  drawn = null;
  vi.useRealTimers();
  Object.assign(server, { answer: { ok: true }, sent: [], refreshed: 0 });
});
/** The card as a person presses it. */
const open = async (over: Partial<CreateContext> = {}) => (drawn = await pressable(<CreateEvent door="new" contexts={[ctx(over)]} />));

// 4a (UI/UX Lead, 28 Dec 2026): 8 presses to 6 for a first event. The name has no standard to keep and nothing is stored until Create,
// so the Change before it and the Save after it guarded nothing. Each row holds the part of `NameBox` or `CreateForm` it names.
describe("the name is the card's title, and the title is its box, always open", () => {
  const box = () => drawn!.find("the name box", (n) => n.nodeName === "INPUT" && n.getAttribute("aria-label") === "Name");
  const title = () => String(box().props.value);
  const type = (value: string) => drawn!.fire(box(), "onChange", { target: { value } });
  const pick = (says: RegExp) => drawn!.fire(drawn!.find(String(says), (n) => n.nodeName === "INPUT" && n.props.type === "radio" && says.test(String(n.props.value))), "onChange");
  const saysUnder = () => drawn!.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("data-create-name-says") !== null);

  it("the box is in the heading with the proposed name in it; no Change, no Save, no name line: still four lines", () => {
    const html = draw();
    expect(html).toMatch(/<h2 class="c-title"><input[^>]*class="cr-name-box"[^>]*aria-label="Name"[^>]*value="[^"]*Saturday[^"]*"/);
    expect(html).not.toContain("Change the name");
    expect(html).not.toContain("Save name");
    expect(html.match(/data-setup-row=/g)).toHaveLength(4);
    expect(html).not.toContain('data-setup-row="name"');
    expect(html, "the kicker still says what is being made").toContain('<p class="c-club">New event</p>');
  });

  it("it is not given the keyboard on arrival; entered, its words are selected; Enter puts the keyboard down and creates nothing", async () => {
    const card = await open();
    expect(card.box.ownerDocument.activeElement, "it took the keyboard on arrival").not.toBe(box());
    box().focus();
    card.fire(box(), "onFocus");
    expect(box().selected, "the words are not selected").toBe(1);
    let stopped = 0;
    card.fire(box(), "onKeyDown", { key: "Enter", preventDefault: () => void (stopped += 1) });
    await act(async () => {});
    expect(stopped, "Enter was left to the page").toBe(1);
    expect(card.box.ownerDocument.activeElement, "the keyboard stayed in the box").toBeNull();
    expect(server.sent, "Enter created the event").toEqual([]);
  });

  it("the title says the weekday of the day being picked, before and after it is saved", async () => {
    const card = await open();
    expect(title()).toContain("Saturday");
    card.press(card.button("Change When"));
    card.fire(card.find("the first day", (n) => n.nodeName === "INPUT" && n.props.type === "date"), "onChange", { target: { value: "2026-12-06" } });
    expect(title(), "the title waited for Save").toContain("Sunday");
    card.press(card.button("Save date"));
    expect(title()).toContain("Sunday");
  });

  it("there is one name box, whichever line is open", async () => {
    const card = await open();
    card.press(card.button("Change What"));
    expect(() => box()).not.toThrow();
  });

  it("the app's own name follows the choice until somebody types in the box; a typed one stays, and is what Create sends", async () => {
    const card = await open();
    const first = title();
    card.press(card.button("Change What"));
    pick(/^knockout$/);
    card.press(card.button("Save choice"));
    expect(title(), "the proposed name did not follow What").not.toBe(first);
    type("Autumn Medal");
    expect(title()).toBe("Autumn Medal");
    card.press(card.button("Change What"));
    pick(/^one$/);
    card.press(card.button("Save choice"));
    expect(title(), "a typed name was changed for her").toBe("Autumn Medal");
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect((server.sent[0] as { create: { name: string } }).create.name).toBe("Autumn Medal");
  });

  it("an empty name: Create says so directly under the box, the keyboard goes to the box, nothing is said over the button and nothing is sent", async () => {
    const card = await open();
    type("  ");
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent).toEqual([]);
    expect(saysUnder().map((n) => n.textContent)).toEqual(["Give it a name."]);
    expect(saysUnder()[0].getAttribute("role")).toBe("alert");
    expect(card.box.ownerDocument.activeElement, "the keyboard did not go to the box").toBe(box());
    expect(box().getAttribute("aria-describedby"), "the box does not point at what is said of it").toBe(saysUnder()[0].getAttribute("id"));
    expect(card.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("data-room-state") === "refused"), "it is said over the Create button too").toEqual([]);
    expect(card.text().split("Give it a name.")).toHaveLength(2);
    // Answered: the words go the moment a name is typed.
    type("Autumn Medal");
    expect(saysUnder()).toEqual([]);
  });
});

describe("each line's editor", () => {
  it("its Save names what it saves: only Create sounds like the end", async () => {
    const card = await open();
    for (const [change, save] of [["Change What", "Save choice"], ["Change When", "Save date"], ["Change Where", "Save course"], ["Change Tees", "Save tees"]]) {
      card.press(card.button(change));
      expect(card.button(save), change).toBeTruthy();
      expect(card.text(), change).not.toMatch(/Save the /);
    }
  });

  it("two courses in the club offer 'Two or more courses', and say how to play the other one; one course does neither", async () => {
    const two = await open();
    two.press(two.button("Change Where"));
    expect(two.text()).toContain("Two or more courses");
    expect(two.text()).toContain("Playing another of your courses? Choose Decide later, then pick it on Event details.");
    two.close();
    const one = await open({ courses: [course("c1", "Larchmere Links")] });
    one.press(one.button("Change Where"));
    expect(one.text()).toContain("The players arrange their own");
    expect(one.text()).not.toContain("Two or more courses");
    expect(one.text()).not.toContain("Playing another of your courses?");
  });

  it("an empty first day is refused where Save was pressed, in words", async () => {
    const card = await open();
    card.press(card.button("Change When"));
    card.fire(card.find("the first day", (n) => n.nodeName === "INPUT" && n.props.type === "date"), "onChange", { target: { value: "" } });
    card.press(card.button("Save date"));
    expect(card.text()).toContain("Choose the first day.");
    card.press(card.button("Cancel"));
    expect(card.text()).not.toContain("Choose the first day.");
  });

  it("the tees a club never said can be changed again once answered, and may be kept as its standard", async () => {
    const card = await open({ home: course("c1", "Larchmere Links", null) });
    const set = (id: string) => card.fire(card.find(id, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === id), "onChange");
    const every = "Use these for every new event at Larchmere Links";
    expect(card.text()).not.toContain(every);
    set("blue");
    expect(card.text(), "the standard is not offered").toContain(every);
    set("white");
    card.press(card.button("Close Tees"));
    expect(card.text(), "the second choice was dropped").toContain("White for men, Red for women");
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({ create: { teeId: "white", keepTees: true } });
  });

  it("a box that can be typed in is on the card's own ground with a strong edge, and its focus is seen", () => {
    const css = stripComments(readFileSync(join(process.cwd(), "src/components/create/create.css"), "utf8"));
    const box = declarationsOf(css, '[data-look="card"] .r-editor .input');
    expect([box["background-color"], box["border-color"]]).toEqual(["var(--color-surface)", "var(--color-rule-strong)"]);
    expect(declarationsOf(css, '[data-look="card"] .r-editor .input:focus-visible')["border-color"]).toBe("var(--color-link)");
  });
});

describe("a league of weeks on a plan that runs no season (ruling 13)", () => {
  const SAYS = "On the Par plan a tournament's rounds fall within 7 days. A season needs a paid plan.";
  const league = async (over: Partial<CreateContext>) => {
    const card = await open(over);
    card.press(card.button("Change What"));
    card.fire(card.find("league", (n) => n.nodeName === "INPUT" && n.props.value === "league"), "onChange");
    card.press(card.button("Save choice"));
    return card;
  };
  const plans = () => drawn!.box.all().filter((n) => n.nodeName === "A" && /^See plans/.test(n.textContent));
  const weeks = (value: string) => drawn!.fire(drawn!.find("the count", (n) => n.nodeName === "INPUT" && n.props.type === "number"), "onChange", { target: { value } });

  it("Create sends nothing, and opens the When line on the reason with the way to the plans", async () => {
    const card = await league({ plan: "free", termsApply: true });
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent, "a season the plan refuses was sent").toHaveLength(0);
    expect(card.text()).toContain(SAYS);
    expect(card.button("Save date"), "the When line did not open").toBeTruthy();
    expect(plans().map((n) => n.props.href)).toEqual(["/organization#plan"]);
    // The weeks saved as they are, refused there again; two weeks are seven days apart, and kept.
    card.press(card.button("Save date"));
    expect(card.text()).toContain(SAYS);
    weeks("2");
    card.press(card.button("Save date"));
    expect(card.text()).not.toContain(SAYS);
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent[0]).toMatchObject({ create: { kind: "league", days: 2 } });
  });

  it("an empty first day is refused with no way to the plans: it is no question of the plan", async () => {
    const card = await league({ plan: "free", termsApply: true });
    card.press(card.button("Change When"));
    card.fire(card.find("the first day", (n) => n.nodeName === "INPUT" && n.props.type === "date"), "onChange", { target: { value: "" } });
    card.press(card.button("Save date"));
    expect(card.text()).toContain("Choose the first day.");
    expect(plans()).toHaveLength(0);
  });

  it("CONTROL: a paid club's league of its usual weeks is sent", async () => {
    const card = await league({ plan: "club", termsApply: true });
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent).toHaveLength(1);
    expect(card.text()).not.toContain(SAYS);
  });
});

describe("a set of tees that cannot be stored", () => {
  const NOT_THESE = "Those tees are no longer on this course. Choose the tees.";
  const chosen = async () => {
    const card = await open();
    card.press(card.button("Change Tees"));
    card.fire(card.find("blue", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === "blue"), "onChange");
    card.press(card.button("Save tees"));
    card.fire(card.find("the name box", (n) => n.getAttribute("aria-label") === "Name"), "onChange", { target: { value: "Autumn Medal" } });
    return card;
  };

  it("refused by the server: the Tees line opens on the reason, the sets are read again, and the name stays", async () => {
    const card = await chosen();
    server.answer = { ok: false, at: "tees", error: NOT_THESE };
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent).toHaveLength(1);
    expect(card.text()).toContain(NOT_THESE);
    expect(card.button("Save tees"), "the Tees line did not open").toBeTruthy();
    expect(server.refreshed, "the sets were not read again").toBe(1);
    expect(card.find("the name box", (n) => n.getAttribute("aria-label") === "Name").props.value, "the name did not stay").toBe("Autumn Medal");
  });

  it("gone from the card before Create is pressed: the same rule says so here, and nothing is sent", async () => {
    const card = await chosen();
    card.show(<CreateEvent door="new" contexts={[ctx({ home: course("c1", "Larchmere Links", "white", TEES.filter((t) => t.id !== "blue")) })]} />);
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent, "a set the course no longer has was sent").toHaveLength(0);
    expect(card.text()).toContain(NOT_THESE);
    expect(card.find("the name box", (n) => n.getAttribute("aria-label") === "Name").props.value, "the name did not stay").toBe("Autumn Medal");
  });
});

/**
 * THE TWO OLDER FORMS OPEN ON A SINGLE ROUND (18 Dec 2026), as this one does: it follows the starting point until the organizer answers
 * the question, and an answer they gave is never changed for them.
 */
describe("How is it played? on the two older forms", () => {
  type Drawn = NonNullable<typeof drawn>;
  const KEYS = ["single", "series", "knockout"];
  const startFrom = (d: Drawn) => d.find("Start from", (n) => n.nodeName === "SELECT" && String(n.props.id).endsWith("-source"));
  const FORMS = [
    {
      name: "Events",
      form: <EventSwitcher events={[]} />,
      said: (d: Drawn) => String(shapeBox(d).props.value),
      answer: (d: Drawn, key: string) => d.fire(shapeBox(d), "onChange", { target: { value: key } }),
    },
    {
      name: "the first tournament",
      form: <CreateFirstTournament first plan="free" />,
      said: (d: Drawn) => shapePresses(d).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => KEYS[shapePresses(d).indexOf(b)]).join(),
      answer: (d: Drawn, key: string) => d.press(shapePresses(d)[KEYS.indexOf(key)]),
    },
  ];
  function shapeBox(d: Drawn) {
    return d.find("How is it played?", (n) => n.nodeName === "SELECT" && String(n.props.id).endsWith("-shape"));
  }
  function shapePresses(d: Drawn) {
    return d.box.all().filter((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") !== null);
  }
  const choose = (d: Drawn, key: string) => d.fire(startFrom(d), "onChange", { target: { value: key } });

  for (const { name, form, said, answer } of FORMS) {
    it(`${name}: a single round is chosen already, and a knockout to start from is not filed as one`, async () => {
      drawn = await pressable(form);
      expect(said(drawn)).toBe("single");
      choose(drawn, "knockout");
      expect(said(drawn)).toBe("knockout");
      choose(drawn, "custom");
      expect(said(drawn)).toBe("single");
    });

    it(`${name}: an answer the organizer gave stays, whatever they start from`, async () => {
      drawn = await pressable(form);
      answer(drawn, "series");
      choose(drawn, "knockout");
      expect(said(drawn)).toBe("series");
    });
  }
});

describe("two quiet links under the four answers (the Golf Product Lead, 27 Dec 2026)", () => {
  const list = () => drawn!.find("the list of starting points", (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Start from");
  const choose = (value: string) => drawn!.fire(list(), "onChange", { target: { value } });
  const sent = () => (server.sent[0] as { create: Record<string, unknown> }).create;

  it("says both, once each, and neither is a fifth answer", async () => {
    const html = words(draw({ door: "new" }));
    expect(html).toContain("Something else? |Start from a template|: team cup, four-ball, foursomes, scramble, skins.");
    expect(html).toContain("Just playing with friends? |Start a casual round|.");
    expect(draw({ door: "new" })).toMatch(/<a href="\/match\/new"[^>]*>Start a casual round<\/a>/);
    const card = await open();
    expect(() => list(), "the list is open before it is asked for").toThrow();
    card.press(card.button("Change What"));
    expect(card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === "radio").map((n) => n.props.value)).toEqual(["one", "more", "knockout", "league"]);
  });

  it("the way in for a newcomer already has a casual round of its own on the page: it is not said twice", () => {
    expect(draw({ door: "gate" })).not.toContain("/match/new");
    expect(draw({ door: "gate" })).toContain("Start from a template");
  });

  it("a team cup is three presses: the link, the cup, Create; and it keeps the day, the course and the tees", async () => {
    const card = await open();
    card.press(card.button("Start from a template"));
    choose("team-cup");
    expect(card.text()).toContain("Four-Ball, foursomes & singles — team cup");
    expect(card.text(), "the chosen one does not say what it sets up").toContain("first to more than half wins the cup");
    card.press(card.button("Create tournament"));
    await act(async () => {});
    expect(sent()).toMatchObject({ kind: "tournament", template: "team-cup", days: 2, firstDay: "2026-12-05", where: "one", name: "Team Cup" });
    expect(sent().shape).toBeUndefined();
  });

  it("any of the four answers puts it away, and so does the way back to the standard", async () => {
    const card = await open();
    card.press(card.button("Start from a template"));
    choose("scramble-day");
    card.press(card.button("Change What"));
    const radios = card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === "radio");
    expect(radios.filter((n) => n.props.checked), "one of the four is shown as chosen beside a template").toHaveLength(0);
    card.fire(radios[0], "onChange");
    card.press(card.button("Save choice"));
    expect(card.text()).toContain("One round of stroke play");
    card.press(card.button("Create tournament"));
    await act(async () => {});
    expect(sent().template).toBeUndefined();
    expect(sent()).toMatchObject({ kind: "tournament", days: 1 });
  });

  it("a day saved after it keeps it; one round offers no second day, and a cup's days can be changed", async () => {
    const card = await open();
    card.press(card.button("Start from a template"));
    choose("scramble-day");
    card.press(card.button("Change When"));
    expect(card.text(), "one round cannot be played over two days").not.toContain("More than one day");
    card.fire(card.find("the first day", (n) => n.nodeName === "INPUT" && n.props.type === "date"), "onChange", { target: { value: "2026-12-12" } });
    card.press(card.button("Save date"));
    choose("team-cup");
    card.press(card.button("Change When"));
    expect(card.text()).toContain("More than one day");
    card.press(card.button("Cancel"));
    card.press(card.button("Create tournament"));
    await act(async () => {});
    expect(sent()).toMatchObject({ template: "team-cup", firstDay: "2026-12-12", days: 2 });
  });
});

describe("where the create stands", () => {
  it("on Events it comes after the list's panel, never inside it", () => {
    const slot = '<i data-slot=""></i>';
    const html = renderToStaticMarkup(<EventSwitcher events={[]} createSlot={<i data-slot="" />} />);
    expect(html.endsWith(`</div>${slot}`), "the create is drawn inside Your tournaments").toBe(true);
    expect(html).not.toContain("How is it played?");
    // CONTROL: with no create the panel keeps its own form.
    expect(renderToStaticMarkup(<EventSwitcher events={[]} />)).toContain("How is it played?");
  });

  it("on /new the ground is the club's own, light or dark, and the dock is told there is no tab bar", () => {
    const light = { ...DEFAULT_CLUB_THEME, appearance: "light" as const };
    const html = renderToStaticMarkup(<CreateGround theme={light}><b /></CreateGround>);
    expect(html).toContain('data-appearance="light"');
    expect(html).toContain("--r-tabs:0px");
    expect(html).toContain(themeCss(light, "#create-ground"));
    expect(html).toContain(cardCss(light, '#create-ground [data-look="card"]'));
    const page = readSource("src", "app", "new", "page.tsx");
    expect(page).toMatch(/<CreateGround theme=\{await themeForOrganization\(contexts\[0\]\.organizationId\)\}>\{screen\}<\/CreateGround>/);
    // The same address under the words that are true beside a form that sets it up; the questionnaire keeps its own.
    expect(page).toContain('{shown ? "Your events" : "Set it up yourself"}');
  });
});

describe("the plan's limit is said before any box", () => {
  const limit = { planName: "Free", max: 1, long: true, running: { id: "e1", name: "Zz Spring Medal", state: "Not published yet" } };
  const html = draw({ contexts: [ctx({ limit })] });

  it("draws the limit first, then the create with a knockout already chosen", () => {
    expect(words(html)).toContain("One event at a time");
    expect(words(html)).toContain("Free plan");
    expect(html.indexOf("data-create-limit"), "the limit card is missing").toBeGreaterThan(0);
    expect(html.indexOf('data-setup-row="what"'), "the create is above the limit").toBeGreaterThan(html.indexOf('data-setup-row="plans"'));
    expect(rowOf(html, "what")).toContain("knockout");
    // The one-day event is not on offer, so nothing is said to be a change from it.
    expect(rowOf(html, "what")).not.toContain("The standard one-day event");
    expect(unnamedControls(html)).toEqual([]);
  });

  it("names what is running and where the plans are, in two lines, over the create's four", () => {
    expect(rowOf(html, "running")).toContain("Zz Spring Medal");
    expect(html).toContain('href="/organization#plan"');
    expect([...html.matchAll(/data-setup-row="([a-z]+)"/g)].map((m) => m[1])).toEqual(["running", "plans", "what", "when", "where", "tees"]);
  });

  it("says what does not count, in the ruling's words", () => {
    expect(words(html)).toContain("A knockout or a league does not count. Start one below.");
  });

  it("has one filled button, the Create; the way to the event in the way is a press beside its sentence", () => {
    expect(html.match(/class="c-primary"/g) ?? []).toHaveLength(1);
    const card = html.slice(html.indexOf("data-create-limit"), html.indexOf('data-setup-row="what"'));
    expect(card).toMatch(/<button type="button" class="r-press">Go to Zz Spring Medal<\/button>/);
  });

  it("keeps one h1 on a page that had none: the limit's, with the new event's name under it", () => {
    const page = draw({ door: "new", contexts: [ctx({ limit })] });
    expect(page.match(/<h1/g)).toHaveLength(1);
    expect(page).toContain('<h1 class="c-title">One event at a time</h1>');
    expect(page).toContain('<h2 class="c-title">');
  });

  const offered = (card: Awaited<ReturnType<typeof open>>) => {
    card.press(card.button("Change What"));
    return card.box
      .all()
      .filter((n) => n.nodeName === "INPUT" && n.props.type === "radio")
      .map((n) => n.props.value);
  };

  it("What offers a knockout and a league and nothing that counts; the league is what is sent", async () => {
    const card = await open({ limit });
    expect(offered(card)).toEqual(["knockout", "league"]);
    card.fire(card.find("league", (n) => n.nodeName === "INPUT" && n.props.value === "league"), "onChange");
    card.press(card.button("Save choice"));
    card.press(card.button(/^Create /));
    await act(async () => {});
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({ create: { kind: "league" } });
  });

  describe("for a club whose plan runs nothing over weeks (ruling 13)", () => {
    const par = { limit: { ...limit, long: false }, plan: "free", termsApply: true };
    const alone = draw({ door: "new", contexts: [ctx(par)] });

    it("draws the limit alone: no create under it, and no event named that could be started", () => {
      expect([...alone.matchAll(/data-setup-row="([a-z]+)"/g)].map((m) => m[1])).toEqual(["running", "plans"]);
      expect(words(alone)).not.toMatch(/knockout|league|does not count/i);
      expect(alone).toContain('<h1 class="c-title">One event at a time</h1>');
      expect(unnamedControls(alone)).toEqual([]);
    });

    it("has the one filled button, the way to the event in the way", () => {
      expect(alone.match(/class="c-primary"/g) ?? []).toHaveLength(1);
      expect(alone).toMatch(/<button type="button" class="c-primary">Go to Zz Spring Medal<\/button>/);
    });
  });

  it("CONTROL: with no limit there is no limit card, and all four are offered", async () => {
    expect(draw()).not.toContain("data-create-limit");
    expect(draw()).not.toContain("does not count");
    expect(offered(await open())).toEqual(["one", "more", "knockout", "league"]);
  });
});
