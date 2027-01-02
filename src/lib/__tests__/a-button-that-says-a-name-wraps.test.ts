import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ConfirmButton } from "@/components/ConfirmButton";
import { saidFor, sweep, underAFinger, type NamedButton } from "./buttons-that-say-a-name";
import { createElement, pressable } from "./pressable";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A BUTTON WHOSE WORDS CARRY A NAME WRAPS.
 *
 * `.btn` sets `white-space: nowrap` (`src/app/design-system.css`), which is right for "Save" and wrong for "Yes, use
 * <course>": a label that carries a course, a player or a tournament is as long as that name, and on a phone 320 wide it
 * does not clip, it pushes the whole page sideways. On 23 Dec 2026 the nightly found one (`ChoosePlayedCourse`) and a
 * measuring round found six more. The cure is one class, `btn-name`, beside `btn` in a row that wraps, or `btn-block`
 * where the button has its column to itself. `ConfirmButton` puts it on both presses when it is told `saysAName`.
 *
 * WHAT IT FINDS (`buttons-that-say-a-name.ts`, read from the syntax tree): every `<button>`, `<a>`, `<Link>` and `<label>`
 * in `src/components` and `src/app` that can be a `.btn`, whose words carry a name and which has neither class; and every
 * `ConfirmButton` whose words carry one and which is not told so.
 *
 * WHAT IT CANNOT SEE: A NAME THAT ARRIVES AS `.label`. Over twenty buttons say an `x.label`, nearly all fixed words. The two
 * that say people (`MatchKeeper`, `MatchStrokeKeeper`) are pinned below by hand; A NEW ONE IS NOT CAUGHT HERE. Nor is a class
 * handed in as a prop, or a label that is long for another reason. What a button looks like is measured in the browser
 * (`expectButtonInsideTheEdge` in `e2e/overflow.ts`).
 */

/** Buttons that say a name and need no class, by file: how many, and why. A file whose count changes turns this red either way. */
const NO_NEED: Record<string, { buttons: number; because: string }> = {
  "src/components/AccessClient.tsx": { buttons: 2, because: "both stand in a table that scrolls in its own box, where a button that wraps is squeezed to a column of letters; one says only Cancel or Keep" },
  "src/components/ClubHandicapPanel.tsx": { buttons: 1, because: "stands in a table that scrolls in its own box, as above" },
  "src/components/RoundCloseAsk.tsx": { buttons: 2, because: "its two answers are fixed words, never a name: \"Close anyway\" and \"Keep it open\", or a casual round's \"Finish anyway\" and \"Not yet\" (CASUAL_ASK)" },
  "src/components/RoundHandicaps.tsx": { buttons: 1, because: "its round is roundLabel, always \"Round 2\", never the organizer's own words" },
  "src/components/RoundReadyCard.tsx": { buttons: 2, because: "a link and a ConfirmButton; their round is roundOrWeekLabel, always \"Round 2\" or \"Week 3\"" },
  "src/components/ThemePicker.tsx": { buttons: 1, because: "names a pair of colours from the app's own list" },
  "src/app/(app)/courses/page.tsx": { buttons: 1, because: "names one of the app's own screens" },
};

/** Buttons whose own style deals with a long name, from before the class: by file, how many. A new button takes the class instead. */
const OWN_STYLE: Record<string, number> = {
  "src/components/CourseSetupPrompt.tsx": 1,
  "src/components/VenuePrompt.tsx": 2,
  // These two cut a tournament's name short inside a button as wide as the card. A person's name is never cut short.
  "src/components/TournamentSwitcher.tsx": 1,
  "src/app/(player)/me/page.tsx": 1,
};

/** The buttons that say people under the word `.label`, which the sweep cannot tell from fixed words. */
const PEOPLE_AS_A_LABEL = ["src/components/MatchKeeper.tsx", "src/components/MatchStrokeKeeper.tsx"];

function screenFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? (d.name === "__tests__" ? [] : screenFiles(join(dir, d.name))) : d.name.endsWith(".tsx") ? [join(dir, d.name).replace(/\\/g, "/")] : [],
  );
}

const counted = (files: string[]) => files.reduce<Record<string, number>>((n, f) => ({ ...n, [f]: (n[f] ?? 0) + 1 }), {});
const line = (b: NamedButton) => `${b.file}:${b.line} <${b.tag}> ${b.says}`;

describe("a button whose words carry a name wraps", () => {
  const button = (cls: string, words = "Replace {player.name}", rest = "") => `<button type="button" className=${cls}${rest} onClick={() => press(x)}>${words}</button>`;
  const read = (jsx: string, before = "") => sweep("x.tsx", `${before}\nexport const X = () => (${jsx});`);
  const cures = (jsx: string, before = "") => read(jsx, before).named.map((b) => b.cure);

  it("CONTROL: finds a name wherever it stands, on every kind of button", () => {
    expect(cures(button('"btn btn-primary"', "{pending ? \"Saving…\" : asked.question.yes}")), "the answer to a question").toEqual(["none"]);
    expect(cures(button('"btn"', "{pending ? \"Replacing…\" : `Replace ${player.name}`}")), "inside a template").toEqual(["none"]);
    expect(cures(button('"btn"', "{memberName}")), "a camel-case variable").toEqual(["none"]);
    expect(cures(button('"btn"', "{tied.map((t) => t.name).join(\" and \")}")), "several of them").toEqual(["none"]);
    expect(cures(button('"btn"', "{`Yes, hand it to ${asking.name.split(\" \")[0]}`}")), "part of one").toEqual(["none"]);
    expect(cures('<a href={o.href} className="btn">{o.name}</a>'), "a link").toEqual(["none"]);
    expect(cures('<Link href="/x" className="btn">Open {at.name} on Score entry</Link>'), "an app link").toEqual(["none"]);
    expect(cures('<label className={on ? "btn btn-primary" : "btn btn-ghost"}><input type="checkbox" /> {p.name}</label>'), "a tick box's label, its class a choice").toEqual(["none"]);
    expect(cures(button("{`btn ${on ? \"btn-primary\" : \"btn-secondary\"}`}")), "a class worked out in a template").toEqual(["none"]);
    expect(cures(button("{look}"), 'const look = "btn btn-primary";'), "a class kept in a constant").toEqual(["none"]);
    expect(cures(button("{[\"btn\", on && \"btn-primary\"].filter(Boolean).join(\" \")}")), "a class joined from a list").toEqual(["none"]);
  });

  it("CONTROL: leaves alone what says no name", () => {
    for (const words of ["Save", '{"Save name"}', '{p.name ? "Change" : "Add"}', "{p.name && \"Change\"}", '{screenName("/rules")}', '{p.name === "x" ? 1 : 2}']) {
      expect(cures(button('"btn"', words)), words).toEqual([]);
    }
    expect(cures(button('"btn"', '<Icon name="check" /> Save')), "the name of an icon").toEqual([]);
    expect(read(button('"tag"')).seen, "not a .btn").toBe(0);
    expect(read(button('"hole-nav-btn"')).seen, "a class that only ends in btn").toBe(0);
  });

  it("CONTROL: lets the two classes through, on every look the button can have, and never both at once", () => {
    expect(cures(button('"btn btn-name btn-primary"'))).toEqual(["btn-name"]);
    expect(cures(button('"btn btn-primary btn-block"'))).toEqual(["btn-block"]);
    expect(cures(button("{`btn btn-name ${on ? \"btn-primary\" : \"btn-secondary\"}`}"))).toEqual(["btn-name"]);
    expect(cures(button("{on ? \"btn btn-name btn-primary\" : \"btn btn-secondary\"}")), "one look of the two is not cured").toEqual(["none"]);
    expect(read(button('"btn btn-name btn-block"')).broken.join(), "both").toContain("it takes one");
    expect(cures(button('"btn"', "{c.name}", ' style={{ minHeight: 48, whiteSpace: "normal" }}')), "its own style is told apart from the class").toEqual(["own style"]);
    expect(cures(button('"btn"', "{c.name}", " style={{ ...NAME }}"), 'const WRAPS = { whiteSpace: "normal" } as const;\nconst NAME = { ...WRAPS, padding: 6 } as const;'), "a style kept in constants").toEqual(["own style"]);
    expect(cures(button('"btn"', "{c.name}", ' style={{ overflowWrap: "anywhere" }}')), "anywhere does nothing under nowrap").toEqual(["none"]);
  });

  it("CONTROL: a btn-name is one piece, and no size of its own beats the class's", () => {
    const broken = (words: string, rest = "") => read(button('"btn btn-name"', words, rest)).broken;
    expect(broken("{s.name}<span className=\"text-muted\"> · {s.kind}</span>").join(), "words beside a <span>").toContain("one <span>");
    expect(broken("{s.name}{on && <b>now</b>}").join(), "words beside an element that is sometimes there").toContain("one <span>");
    expect(broken("<b>{s.name}</b><i>{s.kind}</i>").join(), "two elements").toContain("one <span>");
    expect(broken("<span>{s.name} <b>{s.kind}</b></span>"), "one <span> round both").toEqual([]);
    expect(broken('<Icon name="check" /> {open ? `Close ${r.name}` : `Reopen ${r.name}`}'), "an icon and words").toEqual([]);
    expect(broken('<input type="checkbox" /> {p.name}'), "a tick box and words").toEqual([]);
    expect(broken("{p.name}", " style={{ minHeight: 44 }}").join()).toContain("minHeight 44");
    expect(broken("{p.name}", " style={{ minHeight: 48 }}")).toEqual([]);
  });

  it("CONTROL: a ConfirmButton that says a name is told so", () => {
    const unasked = (props: string) => read(`<ConfirmButton title={p.name} ${props} onConfirm={go} />`).unasked.length;
    expect(unasked("confirmLabel={`Yes, ${p.name} withdrew`}"), "the second press").toBe(1);
    expect(unasked("label={`${side.label} concedes`} confirmLabel=\"Record it\""), "the first, by a side's label").toBe(1);
    expect(unasked("saysAName confirmLabel={`Yes, ${p.name} withdrew`}")).toBe(0);
    expect(unasked("saysAName={false} confirmLabel={`Yes, ${p.name} withdrew`}"), "told it does not").toBe(1);
    expect(unasked("label=\"Withdrew\" confirmLabel={r.code ? `Stop ${short(r.code)}` : \"Make a code\"}"), "no name but in the title").toBe(0);
  });

  const files = [...screenFiles("src/components"), ...screenFiles("src/app")];
  const results = files.map((f) => sweep(f, readSource(f)));
  const named = results.flatMap((r) => r.named);

  it("CONTROL: reads the screens, their buttons and their two-press buttons", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(files).toContain("src/components/rounds/ChoosePlayedCourse.tsx");
    expect(files).toContain("src/app/(app)/entry/page.tsx");
    expect(results.reduce((n, r) => n + r.seen, 0), "too few .btn buttons to be reading them").toBeGreaterThan(600);
    expect(results.reduce((n, r) => n + r.confirms, 0), "too few ConfirmButtons to be reading them").toBeGreaterThan(35);
    expect(named.length, "too few buttons that say a name to be finding them").toBeGreaterThan(20);
    for (const [file, { because }] of Object.entries(NO_NEED)) expect(because.length, `${file} says no reason`).toBeGreaterThan(20);
  });

  it("every button that says a name wraps, or is listed with the reason it need not", () => {
    const bare = named.filter((b) => b.cure === "none");
    const unasked = results.flatMap((r) => r.unasked);
    const listed = Object.fromEntries(Object.entries(NO_NEED).map(([f, n]) => [f, n.buttons]));
    const found = counted([...bare.map((b) => b.file), ...unasked.map((u) => u.slice(0, u.indexOf(".tsx:") + 4))]);
    const off = (f: string) => found[f] !== listed[f];
    expect(
      found,
      "a button's words carry a name and `white-space: nowrap` keeps them on one line, so a long name pushes the page sideways on a phone. Put `btn-name` beside " +
        "`btn` (or `btn-block`, where it has its column to itself), and `saysAName` on a ConfirmButton. A file in NO_NEED whose count is lower now leaves the list.\n" +
        [...bare.filter((b) => off(b.file)).map(line), ...unasked.filter((u) => off(u.slice(0, u.indexOf(".tsx:") + 4)))].join("\n"),
    ).toEqual(listed);
  });

  it("no new button writes the wrapping itself", () => {
    const own = named.filter((b) => b.cure === "own style");
    expect(counted(own.map((b) => b.file)), `the class does this now\n${own.map(line).join("\n")}`).toEqual(OWN_STYLE);
  });

  it("a player's other matches, which say people under the word label, wrap", () => {
    for (const file of PEOPLE_AS_A_LABEL) {
      const says = results.flatMap((r) => r.labelled).filter((b) => b.file === file);
      expect(says.map((b) => b.cure), `${file}: the link to another match, which reads "David Hall v Michael Reed"`).toEqual(["btn-name"]);
    }
  });

  it("every btn-name keeps the class's own rules: one class, one piece, no smaller size of its own", () => {
    expect(results.flatMap((r) => r.broken)).toEqual([]);
  });
});

describe("the class", () => {
  const css = readSource("src/app/design-system.css");
  const plain = saidFor(css, ".btn")!;
  const px = (v: string | undefined) => Number(/^(\d+(?:\.\d+)?)(?:px)?$/.exec(v ?? "")?.[1] ?? NaN);

  it("wraps inside the button, and leaves room above and below the words", () => {
    expect(plain["white-space"], "CONTROL: a plain .btn stays on one line").toBe("nowrap");
    for (const cls of [".btn.btn-name", ".btn.btn-block"]) {
      const said = saidFor(css, cls) ?? {};
      expect(said["white-space"], cls).toBe("normal");
      expect(said["overflow-wrap"], cls).toBe("anywhere");
      expect(px(said["padding-block"]), `${cls}: the words of a tall button touch its edges`).toBeGreaterThan(0);
    }
    const name = saidFor(css, ".btn.btn-name") ?? {};
    expect([name["min-width"], name["max-width"]], "it keeps its own width, up to its column's").toEqual(["0", "100%"]);
    expect(saidFor(css, ".btn-block")?.width, "a block button still spans its column").toBe("100%");
  });

  it("on one line is no taller than any other button at a desk", () => {
    // One line, the padding and the two 1px borders, against the height every button has. 13.5px is a button's own size; 15px is the largest a btn-name sets.
    const said = saidFor(css, ".btn.btn-name") ?? {};
    for (const size of [px(plain["font-size"]), 15]) {
      expect(size * px(said["line-height"]) + 2 * px(said["padding-block"]) + 2, `at ${size}px`).toBeLessThanOrEqual(px(plain["min-height"]));
    }
  });

  it("is 48px under a finger", () => {
    expect(saidFor(underAFinger(css), ".btn.btn.btn-name")?.["min-height"]).toBe("48px");
  });
});

describe("a two-press button told that it says a name", () => {
  const drawn = (told: boolean) =>
    pressable(
      createElement(ConfirmButton, {
        className: "btn btn-secondary",
        label: "Withdrew",
        title: "Zz Orla Pentreath withdrew",
        confirmLabel: "Yes, Zz Orla Pentreath withdrew",
        onConfirm: () => {},
        // Spread, so this reads the same before the prop exists.
        ...((told ? { saysAName: true } : {}) as object),
      }),
    );

  it.each([
    [true, "wraps on both presses"],
    [false, "stays on one line, as it stands in a table's row"],
  ])("told %s: %s", async (told) => {
    const screen = await drawn(told);
    try {
      const classes = (n: { getAttribute: (k: string) => string | null }) => (n.getAttribute("class") ?? "").split(" ");
      const first = screen.button(/Withdrew$/);
      expect(classes(first).includes("btn-name"), "the first press").toBe(told);
      screen.press(first);
      const second = screen.button(/^\s*Yes, Zz Orla Pentreath withdrew$/);
      expect(classes(second).includes("btn-name"), "the second press").toBe(told);
      expect((second.props.style as { whiteSpace?: string }).whiteSpace === "nowrap", "the second press writes nowrap on itself").toBe(!told);
      expect(classes(screen.button("Keep")).includes("btn-name"), "Keep says no name").toBe(false);
    } finally {
      screen.close();
    }
  });
});
