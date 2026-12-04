import type { Page } from "@playwright/test";

// THE MEASUREMENTS SHARED BY THE WHOLE-APP SPECS AND THE BUILT-SCREEN SPEC (X1). Moved here unchanged from
// `legible.spec.ts` (illegibleText) and `touch.spec.ts` (undersizedTargets) so that both walks and
// `built-screen-checks.spec.ts` ask the page the same question: one rule, one place.

export interface Illegible {
  text: string;
  ratio: number;
  floor: number;
  color: string;
  size: number;
  where: string;
}

export async function illegibleText(page: Page): Promise<Illegible[]> {
  return page.evaluate(() => {
    type RGB = { r: number; g: number; b: number; a: number };

    /**
     * Let the BROWSER decode the colour, rather than a regex.
     *
     * The first version of this file scraped the numbers out of the computed
     * value with `/[\d.]+/g`, which is correct for `rgb(233, 233, 237)` and
     * catastrophic for `color(srgb 0.913725 0.913725 0.929412 / 0.72)` —
     * Chrome's serialisation whenever a colour comes through `color-mix()`,
     * and the form most of this app's muted text arrives in. Those components
     * are 0–1, so reading them as 0–255 turns near-white into near-black, and
     * the sweep reported 261 illegible strings on a dashboard that is fine.
     *
     * It reported them CALMLY, with plausible ratios and real text, which is
     * the failure this file's control exists to catch and did catch: the dark
     * control went red on its own first line.
     *
     * A 1x1 canvas cannot make that mistake. Whatever syntax Chrome accepts —
     * `rgb`, `color()`, `oklch`, a keyword — it rasterises to the same four
     * bytes the screen gets, which is the thing being asked about anyway.
     */
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const parse = (c: string): RGB | null => {
      if (!ctx) return null;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    };

    /** `fg` painted over `bg`, which is what the eye is given to read. */
    const over = (fg: RGB, bg: RGB): RGB => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    });

    const lum = ({ r, g, b }: RGB) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };

    const ratio = (a: RGB, b: RGB) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };

    /**
     * The background you would actually SEE behind this text.
     *
     * Walking up rather than reading the element's own, because almost nothing
     * in this app paints its own background: a word sits in a span, in a card,
     * on the ground. Read the element's own and you get `rgba(0, 0, 0, 0)`
     * every time, whose luminance is that of BLACK — so on the dark ground
     * every word scores perfectly and on the light ground every word fails.
     * Either way the answer is about the measurement, not the app.
     *
     * Translucent layers are COMPOSITED rather than skipped. A tinted card at
     * `a: 0.06` over the ground is most of this design system, and treating it
     * as absent measures against a surface nobody is looking at.
     */
    const bgOf = (el: Element): RGB => {
      const stack: RGB[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (!c || c.a === 0) continue;
        stack.push(c);
        if (c.a >= 0.999) break;
      }
      // Nothing opaque above it: the canvas the browser paints on is white.
      let out: RGB = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = stack.length - 1; i >= 0; i--) out = over(stack[i], out);
      return out;
    };

    const out: Illegible[] = [];
    for (const el of document.querySelectorAll("body *")) {
      // Leaves only. A wrapper's `textContent` is its children's, so counting
      // it measures the same words again against the wrapper's own styles.
      if (el.children.length) continue;

      const text = (el.textContent ?? "").trim();
      if (text.length < 2) continue;

      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      // Deliberately faded things — a placeholder, a toast on its way out —
      // are not a legibility fault, and flagging them is how a sweep becomes
      // something somebody switches off.
      if (Number(cs.opacity) < 0.5) continue;
      /**
       * INACTIVE CONTROLS ARE EXEMPT, and that is WCAG 1.4.3 rather than a
       * convenience: "text that is part of an inactive user interface
       * component ... has no contrast requirement".
       *
       * It matters here because Chrome's own UA stylesheet paints a disabled
       * button `rgba(16, 16, 16, 0.3)` on a light ground and
       * `rgba(255, 255, 255, 0.3)` on a dark one. The availability calendar
       * disables the days either side of the month, so every one of them
       * reported ~2:1 in a colour no stylesheet in this repository sets —
       * which reads as a finding and is the browser doing what it is told.
       *
       * Checked up the tree because the attribute sits on the button and the
       * text is in a span inside it.
       */
      if (el.closest("[disabled], [aria-disabled='true'], :disabled")) continue;

      const box = el.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) continue;

      const fg = parse(cs.color);
      if (!fg || fg.a === 0) continue;

      const size = parseFloat(cs.fontSize);
      const bold = Number(cs.fontWeight) >= 700;
      // WCAG 1.4.3: large text is 24px, or 18.66px when bold.
      const floor = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;

      // The foreground is COMPOSITED over its background before the ratio is
      // taken. Most of this app's muted text is a full-strength colour at
      // `a: 0.72`, and comparing the unblended value credits it with contrast
      // the eye is never given.
      const bg = bgOf(el);
      const cr = ratio(over(fg, bg), bg);
      if (cr < floor) {
        // Where it lives, not just what it says. A ratio and a word send you
        // grepping for a string that is often generated; the ancestor chain
        // names the component.
        const where: string[] = [];
        for (let n: Element | null = el; n && where.length < 4; n = n.parentElement) {
          where.push(n.tagName.toLowerCase() + (n.className ? `.${String(n.className).split(" ")[0]}` : ""));
        }
        out.push({
          text: text.slice(0, 30),
          ratio: Math.round(cr * 100) / 100,
          floor,
          color: cs.color,
          size: Math.round(size),
          where: where.join(" < "),
        });
      }
    }
    return out;
  });
}

/**
 * Every visible target on the page that is under the platform minimum.
 *
 * MEASURING THE RIGHT BOX is most of this. Two corrections, both found by
 * running the sweep and reading what it accused rather than trusting it:
 *
 * A native checkbox or radio is about 13px and always will be — but when it
 * sits inside a `<label>`, tapping anywhere in that label toggles it, so the
 * label is the target and the input is just the glyph. Measuring the input
 * reports a failure that no user can experience, and "fixing" it would mean
 * inflating checkboxes that are already fine.
 *
 * An `<a>` whose computed display is `inline` is a word in a sentence, not a
 * control. The previous version tested `closest("p")`, which only caught prose
 * inside a paragraph tag and flagged every inline link in a list or a table
 * cell. Display is the honest test: it is what actually distinguishes a link
 * you read from a link you aim at, and it does not depend on which element
 * somebody wrapped the sentence in.
 */
export async function undersizedTargets(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a, [role=button], select, input")]
      .map((el) => {
        // A labelled checkbox or radio is tapped by its label.
        const label = el.closest("label");
        const box = label && el.tagName === "INPUT" ? label : el;
        return { el, box };
      })
      .filter(({ el, box }) => {
        const cs = getComputedStyle(box);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        // Hidden from people on purpose — the interest form's trap for scripts sits off screen in an
        // aria-hidden box, out of the tab order. Nobody is asked to tap it. (A control a person CAN
        // reach inside aria-hidden is a fault the accessibility walk reports.)
        if (el.closest('[aria-hidden="true"]')) return false;
        const r = box.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        // A link set inline is text in a sentence, not a target.
        if (el.tagName === "A" && getComputedStyle(el).display === "inline") return false;
        return r.height < 44 || r.width < 24;
      })
      .map(({ el, box }) => ({
        tag: el.tagName,
        cls: String(el.className ?? "").slice(0, 30),
        // Both sides to two decimals, never rounded to a whole number: a control 43.6px tall must not print as 44,
        // and one that fails on WIDTH must say so (a 44px-tall, 22px-wide stop printed as "44px tall; the floor is 44px").
        h: Math.round(box.getBoundingClientRect().height * 100) / 100,
        w: Math.round(box.getBoundingClientRect().width * 100) / 100,
        text: (el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 24),
      })),
  );
}

/** The smallest text a console screen may set (labels 13px, sentences 14px: `console-type-floor.test.ts`). */
export const TYPE_FLOOR_PX = 13;

export interface SmallText {
  text: string;
  size: number;
  where: string;
}

/**
 * EVERY LEAF OF VISIBLE TEXT SET UNDER THE TYPE FLOOR, by its COMPUTED size (what the person is given), where
 * `console-type-floor.test.ts` reads the source. Two exemptions, each said beside the source rule: the tab bar
 * (`.m-tab`, 12px, the icon carries the meaning) and the scorecard grid (`sc-*` classes), which keeps its density.
 * Text a screen reader hears and nobody sees (under 4px a side) and text in a hidden or inactive box is skipped,
 * as `illegibleText` does.
 */
export async function textUnderTheFloor(page: Page, floor: number = TYPE_FLOOR_PX): Promise<SmallText[]> {
  return page.evaluate((limit) => {
    const out: Array<{ text: string; size: number; where: string }> = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length) continue;
      if (el.closest("svg, script, style, noscript")) continue;
      const text = (el.textContent ?? "").trim();
      if (text.length < 2) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const box = el.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) continue;
      if (el.closest(".m-tab, [class^='sc-'], [class*=' sc-']")) continue;
      const size = parseFloat(cs.fontSize);
      if (size >= limit) continue;
      // THE WORDMARK'S "HQ" CHIP (QA Director's ruling on X1, 4 Dec 2026). The chip is part of the logotype
      // ("Tourney" plus an "HQ" chip, a drawing, not a spelling: docs/brand-guide.md), and WCAG 1.4.3 exempts text that
      // is part of a logo or brand name. The app's own rule floors it at 10px on purpose (globals.css `.brand-hq`).
      // So: ONLY a `.brand-hq` that sits right after a `.brand-mark` (the lockup, BrandMark.tsx), and ONLY from the text-size floor, and
      // only at 10px or more (the brand floor). A chip at 9px, or any other 10px text, still fails. Touch size, contrast
      // and axe never skip it.
      if (el.classList.contains("brand-hq") && el.previousElementSibling?.classList.contains("brand-mark") && size >= 10) continue;
      const where: string[] = [];
      for (let n: Element | null = el; n && where.length < 4; n = n.parentElement) {
        where.push(n.tagName.toLowerCase() + (n.className && typeof n.className === "string" ? `.${n.className.split(" ")[0]}` : ""));
      }
      out.push({ text: text.slice(0, 30), size: Math.round(size * 10) / 10, where: where.join(" < ") });
    }
    return out;
  }, floor);
}

export interface AxeFault {
  rule: string;
  impact: string;
  help: string;
  /** CSS selectors of the first few elements it names. */
  elements: string[];
}

/**
 * axe (the engine `a11y.spec.ts` runs, from `node_modules`) on the page as it stands, against WCAG 2.1 A and AA,
 * returning the SERIOUS and CRITICAL faults only, each with the selectors of the elements it names. Colour
 * contrast is left to `illegibleText`, which measures against what is really behind each word (as `a11y.spec.ts` does).
 * `axeSource` is the text of `axe.min.js`, read once by the caller.
 */
export async function seriousAxeFaults(page: Page, axeSource: string): Promise<AxeFault[]> {
  await page.evaluate(axeSource);
  return page.evaluate(async () => {
    type Result = { violations: Array<{ id: string; impact: string | null; help: string; nodes: Array<{ target: unknown[] }> }> };
    const axe = (window as unknown as { axe: { run: (ctx: Document, opts: object) => Promise<Result> } }).axe;
    const result = await axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      rules: { "color-contrast": { enabled: false } },
    });
    return result.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => ({
        rule: v.id,
        impact: v.impact ?? "",
        help: v.help,
        elements: v.nodes.slice(0, 3).map((n) => n.target.map(String).join(" ")),
      }));
  });
}
