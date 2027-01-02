import { act, createElement, type ReactElement } from "react";
import { vi } from "vitest";
import { NOT_YET_SEEN_MS } from "@/lib/domain/page-presses";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { commentAt } from "./drawn-words";

/**
 * A COMPONENT THAT CAN BE PRESSED, WITHOUT A BROWSER (C2b, 11 Dec 2026).
 *
 * The score pad's faults are about TIME: a second tap 120 ms after the first, a timer that moves the card between
 * them, a partner's card arriving under the thumb. A picture drawn once (`renderToStaticMarkup`) cannot show one, and no
 * DOM library is installed. So this is the least document React's own renderer will draw into: real React, the real
 * component, its real effects and timers, and a press that runs the handler React holds for that element.
 *
 * It lays nothing out. What is as tall as what is `e2e/group-score-pad.spec.ts`.
 */
type Props = Record<string, unknown> & { onClick?: (e: unknown) => void };

/** A selector this cannot read would otherwise find nothing and pass for an empty screen. */
const refuseSelector = (s: string): never => {
  throw new Error(`the fake document cannot read the selector "${s}"`);
};

class FakeNode {
  nodeType = 1;
  nodeName = "";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  nodeValue = "";
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  attributes: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty: (k: string, v: string) => void (this.style[k] = v) };
  value = "";
  /** A <select>'s own list, which React walks; nothing here chooses from one. */
  options: FakeNode[] = [];
  selected = 0;
  constructor(public ownerDocument: FakeDocument) {}
  get tagName() { return this.nodeName; }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  /** Read by React as it takes over a page the server drew, and by nothing else here. */
  get nextSibling(): FakeNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get data() { return this.nodeValue; }
  hasAttribute(k: string) { return k in this.attributes; }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.childNodes = v === "" ? [] : [this.ownerDocument.createTextNode(v)]; }
  appendChild(c: FakeNode) { return this.insertBefore(c, null); }
  insertBefore(c: FakeNode, before: FakeNode | null) {
    c.parentNode?.removeChild(c);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild(c: FakeNode) {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    c.parentNode = null;
    return c;
  }
  setAttribute(k: string, v: unknown) { this.attributes[k] = String(v); }
  removeAttribute(k: string) { delete this.attributes[k]; }
  getAttribute(k: string) { return this.attributes[k] ?? null; }
  /** React writes it as an attribute, and a component asks the element for it. */
  get disabled() { return "disabled" in this.attributes; }
  addEventListener() {}
  removeEventListener() {}
  select() { this.selected += 1; }
  focus() { this.ownerDocument.activeElement = this; }
  /** The keyboard put down: nothing has it, where this had. */
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  /** Nothing is laid out here, so there is nowhere to scroll to (`bringIntoView`). */
  scrollIntoView() {}
  /** And everything stands at the top, until a test says where; nothing has a height. */
  getBoundingClientRect(): { top: number; height?: number } { return { top: 0, height: 0 }; }
  /** Enough of a selector for "where does the keyboard go": `tag`, `tag[type="radio"]` and `:checked` on either, separated by commas. */
  querySelector(list: string): FakeNode | null {
    const wanted = list.split(",").map((s) => /^([a-z]+)(?:\[type="([a-z]+)"\])?(:checked)?$/.exec(s.trim()) ?? refuseSelector(s));
    return this.all().find((n) => wanted.some(([, tag, type, checked]) => n.nodeName === tag.toUpperCase() && (!type || n.props.type === type) && (!checked || n.props.checked === true))) ?? null;
  }
  /** The props React holds for this element now: its live handlers. */
  get props(): Props {
    const key = Object.keys(this).find((k) => k.startsWith("__reactProps$"));
    return key ? (this as unknown as Record<string, Props>)[key] : {};
  }
  all(): FakeNode[] { return this.childNodes.flatMap((c) => [c, ...c.all()]); }
}

/** Is it inside a `<fieldset disabled>`? */
const inShutFieldset = (n: FakeNode | null): boolean => n !== null && ((n.nodeName === "FIELDSET" && Boolean(n.props.disabled)) || inShutFieldset(n.parentNode));
/** Does this take nothing from a person, as a browser reads it: disabled itself, or by the fieldset it is in? */
export const isShut = (n: FakeNode): boolean => Boolean(n.props.disabled) || inShutFieldset(n.parentNode);

/** Is this a button of a question put to the person, and not a control that says why it is refused? */
const inAQuestion = (n: FakeNode): boolean => n.parentNode !== null && (n.parentNode.props.role === "alertdialog" || inAQuestion(n.parentNode));

/** Is this the press of a room's dock, which takes nothing for a second after it has become another act? */
const inTheDock = (n: FakeNode): boolean => n.parentNode !== null && (n.parentNode.props["data-dock"] !== undefined || inTheDock(n.parentNode));

class FakeDocument {
  nodeType = 9;
  activeElement: FakeNode | null = null;
  defaultView = globalThis;
  documentElement = {};
  addEventListener() {}
  removeEventListener() {}
  createElement(name: string) { return Object.assign(new FakeNode(this), { nodeName: name.toUpperCase() }); }
  createElementNS(ns: string, name: string) { return Object.assign(this.createElement(name), { namespaceURI: ns, nodeName: name }); }
  createTextNode(v: string) { return Object.assign(new FakeNode(this), { nodeType: 3, nodeName: "#text", nodeValue: v }); }
}

export type Pressable = FakeNode;

const LETTERS: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };
const asWritten = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27);/g, (m) => LETTERS[m]);
const NO_END = new Set(["INPUT", "BR", "HR", "IMG", "META", "LINK"]);
/** The page as the server drew it, put into `into`: the markup React's own server writes, and no other. */
function asTheServerDrewIt(html: string, into: FakeNode) {
  const doc = into.ownerDocument;
  let at = into;
  let read = 0;
  // A comment is walked to its end (`commentAt`); an end tag, a tag or a run of text is matched where the last part stopped, and nowhere later.
  const part = /<\/([\w-]+)>|<([\w-]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/y;
  while (read < html.length) {
    const comment = commentAt(html, read);
    if (comment) {
      at.appendChild(Object.assign(doc.createTextNode(comment.holds), { nodeType: 8, nodeName: "#comment" }));
      read = comment.ends;
      continue;
    }
    part.lastIndex = read;
    const found = part.exec(html);
    if (!found) break;
    const [whole, end, tag, attrs, shut, text] = found;
    read += whole.length;
    if (end) at = at.parentNode!;
    else if (text !== undefined) at.appendChild(doc.createTextNode(asWritten(text)));
    else {
      const el = at.appendChild(doc.createElement(tag));
      for (const [, name, value] of attrs.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) el.setAttribute(name, asWritten(value ?? ""));
      if ("value" in el.attributes) el.value = el.attributes.value;
      if (!shut && !NO_END.has(el.nodeName)) at = el;
    }
  }
  if (read !== html.length) throw new Error(`the fake document cannot read ${html.length - read} letters of the server's markup`);
  if (at !== into) throw new Error(`the server's markup leaves <${at.nodeName}> open`);
}

/**
 * Draws `element` and hands back the ways to look at it and press it. Call `close()` when done.
 *
 * `beforeItIsLive`: the page is the server's own markup first, as on a phone whose script is still on its way; this is what the person
 * does to it then, given every element on it; and only after that does React take the page over (`hydrateRoot`). A page React does not
 * take over as it stands is an error, never drawn again from nothing: the person's letters would go with it.
 */
export async function pressable(element: ReactElement, beforeItIsLive?: (page: FakeNode[]) => void) {
  const doc = new FakeDocument();
  const kept = new Map<string, string>();
  /** The tab's own store: it outlives the page, so a test that draws the screen again has loaded it again. */
  const tab = new Map<string, string>();
  const was: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => {
    was[k] = (globalThis as Record<string, unknown>)[k];
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  };
  set("document", doc);
  set("HTMLIFrameElement", class {});
  set("IS_REACT_ACT_ENVIRONMENT", true);
  set("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  set("sessionStorage", { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v), removeItem: (k: string) => void tab.delete(k) });
  /** What the page listens for on the window. Nothing here happens unless a test says it did ("heard" below). */
  const listening: { type: string; hears: (e: unknown) => void }[] = [];
  set("addEventListener", (type: string, hears: (e: unknown) => void) => void listening.push({ type, hears }));
  set("removeEventListener", (type: string, hears: (e: unknown) => void) => {
    const at = listening.findIndex((l) => l.type === type && l.hears === hears);
    if (at >= 0) listening.splice(at, 1);
  });
  set("window", globalThis);
  // React reads it as it loads. Node 24 has one of its own and the Node 20 CI runs on has none, so it is given here, the same on both.
  set("navigator", { userAgent: "" });
  const { createRoot, hydrateRoot } = await import("react-dom/client");
  const box = doc.createElement("div");
  let root: ReturnType<typeof createRoot>;
  if (beforeItIsLive) {
    const { renderToString } = await import("react-dom/server");
    asTheServerDrewIt(renderToString(element), box);
    beforeItIsLive(box.all());
    const refused: unknown[] = [];
    await act(async () => void (root = hydrateRoot(box as unknown as HTMLElement, element, { onRecoverableError: (e) => void refused.push(e) })));
    if (refused.length > 0) throw refused[0];
  } else {
    root = createRoot(box as unknown as HTMLElement);
    act(() => root.render(element));
  }
  const show = (e: ReactElement) => act(() => root.render(e));
  const find = (what: string, is: (n: FakeNode) => boolean): FakeNode => {
    const hits = box.all().filter((n) => n.nodeType === 1 && is(n));
    if (hits.length !== 1) throw new Error(`${hits.length} of "${what}" on the screen`);
    return hits[0];
  };
  return {
    box,
    show,
    kept,
    tab,
    find,
    text: () => box.textContent,
    /** A control by the name a person or a screen reader has for it. */
    button: (name: string | RegExp) =>
      find(String(name), (n) => {
        const said = n.getAttribute("aria-label") ?? n.textContent;
        return n.nodeName === "BUTTON" && (typeof name === "string" ? said === name : name.test(said));
      }),
    /**
     * A real button that is `disabled` takes no click, so neither does this. Where a question has only just come (`CardConflict`), the
     * person reads it first: the press waits until its buttons take one, as a browser test's click does; so it does for a dock whose press has just
     * become another act. To press sooner, `fire`.
     * What listens on the window for a click hears it before the control does.
     */
    press: (n: FakeNode) => {
      if (isShut(n)) throw new Error(`pressed a disabled control: ${n.getAttribute("aria-label") ?? n.textContent}`);
      if (n.props["aria-disabled"] === "true" && vi.isFakeTimers() && inAQuestion(n)) act(() => void vi.advanceTimersByTime(NOT_YET_SEEN_MS));
      if (n.props["aria-disabled"] === true && vi.isFakeTimers() && inTheDock(n)) act(() => void vi.advanceTimersByTime(NEW_ACT_MS));
      // Nothing is handed back: a handler that waits for the club returns a promise, and an `act` given one nobody awaits draws no answer.
      act(() => {
        listening.filter((l) => l.type === "click").forEach((l) => l.hears({ type: "click" }));
        n.props.onClick?.({ currentTarget: n });
      });
    },
    /** Any other handler, by its React name. */
    fire: (n: FakeNode, handler: string, e: Record<string, unknown> = {}) => act(() => (n.props[handler] as (e: unknown) => void)({ currentTarget: n, ...e })),
    /** Something happens to the window: the signal comes back ("online"). Refused where nothing on the page is listening. */
    heard: (type: string) => {
      const now = listening.filter((l) => l.type === type);
      if (now.length === 0) throw new Error("nothing on the page listens for " + type);
      act(() => now.forEach((l) => l.hears({ type })));
    },
    close: () => {
      act(() => root.unmount());
      for (const [k, v] of Object.entries(was)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    },
  };
}

export { act, createElement };
