import type { Page } from "./coverage";

/**
 * WHERE A DROP-DOWN'S WORDS END AND ITS ARROW BEGINS, in px from the box's left edge. The arrow is two background pictures (`select.input`,
 * `design-system.css`), so no element can be asked for it: it is read from the box's own computed style, and the words are measured as
 * the page draws them, in a line of the box's own type, up to where the box cuts them. `name`: how the box's name to a screen reader
 * begins. `needs`: how much of the words has to be whole; `whole` is where that ends uncut.
 */
export const arrowAndWords = (page: Page, name: string, needs: string) =>
  page.evaluate(([named, must]) => {
    const box = [...document.querySelectorAll("select")].find((one) => one.getAttribute("aria-label")?.startsWith(named));
    if (!box) throw new Error(`no drop-down is named "${named}"`);
    const cs = getComputedStyle(box);
    const px = (v: string) => parseFloat(v) || 0;
    const wide = (words: string) => {
      // Each part of the type by its own name: the short form, `font`, is empty in a computed style that asks for figures of one width.
      const line = document.createElement("span");
      line.textContent = words;
      Object.assign(line.style, { position: "absolute", whiteSpace: "pre", fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, letterSpacing: cs.letterSpacing, fontVariantNumeric: cs.fontVariantNumeric, textTransform: cs.textTransform });
      document.body.append(line);
      const { width } = line.getBoundingClientRect();
      line.remove();
      return width;
    };
    const says = box.selectedOptions[0].text;
    const starts = px(cs.borderLeftWidth) + px(cs.paddingLeft);
    const cutAt = box.offsetWidth - px(cs.borderRightWidth) - px(cs.paddingRight);
    const inside = box.offsetWidth - px(cs.borderLeftWidth) - px(cs.borderRightWidth);
    const sizes = cs.backgroundSize.split(",").map(px);
    // Each is "calc(100% - 15px)": from the right, once the picture's own width is taken off.
    const arrow = cs.backgroundPositionX.split(",").map((at, i) => {
      const [, share = "0", off = "0"] = /(-?[\d.]+)%(?:\s*([+-]\s*[\d.]+)px)?/.exec(at) ?? [];
      return px(cs.borderLeftWidth) + (Number(share) / 100) * (inside - sizes[i]) + Number(off.replace(/\s/g, ""));
    });
    return { says, wordsEnd: Math.min(starts + wide(says), cutAt), whole: starts + wide(must), cutAt, arrowStarts: Math.min(...arrow) };
  }, [name, needs] as const);
