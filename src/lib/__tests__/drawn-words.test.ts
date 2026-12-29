import { createElement, Fragment } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { commentAt, drawnWords, wordsOnThePage } from "./drawn-words";

/** `wordsOnThePage`: what a test reads off a page it drew. The pages are React's own, and each answer is what a person would read. */
describe("the words on a page drawn in a test", () => {
  it("two boxes are two words, and a run of spaces is one", () => {
    const page = createElement("ul", null, createElement("li", { key: "a" }, "Flight A"), createElement("li", { key: "b" }, "1  match\n to play"));
    expect(wordsOnThePage(renderToStaticMarkup(page)).trim()).toBe("Flight A 1 match to play");
  });

  it("a sentence React parts with its own comment is one sentence", () => {
    const html = renderToString(createElement("p", null, "Flight ", "B", ": ", 1, " match"));
    expect(html, "CONTROL: React parted it").toContain("<!--");
    expect(wordsOnThePage(html).trim()).toBe("Flight B: 1 match");
  });

  it("a comment goes whole, whatever it holds", () => {
    expect(wordsOnThePage("won<!-- a <b>tag</b> > in it --> 3 up")).toBe("won 3 up");
  });

  it("the five characters are read back, and what was typed as a tag is still what was typed", () => {
    const typed = `Dee's "best" 3&2 <b>won</b>`;
    const html = renderToStaticMarkup(createElement(Fragment, null, createElement("p", { title: "a > b" }, typed)));
    expect(html, "CONTROL: React wrote them another way").toContain("&#x27;");
    expect(wordsOnThePage(html).trim()).toBe(typed);
  });

  it("each is read back once: a person who typed &lt; reads &lt;", () => {
    for (const typed of ["&lt;", "&amp;", "&amp;lt;", "&#x27;"]) expect(wordsOnThePage(renderToStaticMarkup(createElement("p", null, typed))).trim()).toBe(typed);
  });

  it("a page cut off inside a tag or a comment is refused, never read as saying nothing", () => {
    expect(() => wordsOnThePage("won <b")).toThrow("a tag that never ends");
    expect(() => wordsOnThePage("won <!-- 3 up")).toThrow("a tag that never ends");
  });

  it("CONTROL: tags aside, not a word is swallowed, and none is added", () => {
    const page = createElement("tr", null, createElement("th", { key: "a", title: "a > b" }, createElement("span", null, "Name"), " and ", createElement("b", null, "index")), createElement("td", { key: "b" }, "zz-Dee"));
    const html = renderToStaticMarkup(page);
    expect(html, "CONTROL: there are tags to take out").toContain("<span>");
    expect(drawnWords(html)).toBe("Name and indexzz-Dee");
    expect(drawnWords("4 up")).toBe("4 up");
    expect(drawnWords("")).toBe("");
  });

  it("a comment is found where it begins, whole, and nowhere else", () => {
    const html = "won<!-- a <b>tag</b> > in it --> 3 up";
    expect(commentAt(html, 3)).toEqual({ holds: " a <b>tag</b> > in it ", ends: html.indexOf(" 3 up") });
    expect([commentAt(html, 0), commentAt(html, 4), commentAt("won <!-- 3 up", 4)]).toEqual([null, null, null]);
  });

  it("a page with no tags is its own words", () => {
    expect(wordsOnThePage("")).toBe("");
    expect(wordsOnThePage("4 up")).toBe("4 up");
  });
});
