import type { ReactElement } from "react";
import { expect } from "vitest";
import { act, pressable, type Pressable } from "./pressable";

/**
 * THE SCREENS OF PIECE D OF D19-UNTOUCHED-BOX, PRESSED WITHOUT A BROWSER: the Money screen's stake box (`ContestsClient`), the skins
 * card's Save (`SkinsPotClient`), the cup tile (`CupTile`), the league's settings (`LeagueSettings`) and a round's allowance line
 * (`RoundAllowance`). Shared by the red rows and their controls. A person's typing is told to the screen the way a keyboard tells it:
 * the figure is in the box, then the box hears `onInput` and `onChange` (the design, section 4.1: typed is told by the input event).
 */
export type Screen = Awaited<ReturnType<typeof pressable>>;

const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
/** Whatever the press started (a transition, a save) has run, and React has drawn what came of it. */
export const settled = () => act(aMoment);

export async function draw(element: ReactElement): Promise<Screen> {
  const screen = await pressable(element);
  await settled();
  return screen;
}

/** The one element on the screen that `is`, failing in words when there is none. */
export function the(screen: Screen, what: string, is: (n: Pressable) => boolean): Pressable {
  const hits = screen.box.all().filter((n) => n.nodeType === 1 && is(n));
  expect(hits.length, `no ${what} on the screen`).toBeGreaterThan(0);
  return hits[0];
}
export const byLabel = (screen: Screen, label: string) => the(screen, `box "${label}"`, (n) => n.getAttribute("aria-label") === label);
export const byId = (screen: Screen, id: string) => the(screen, `#${id}`, (n) => n.getAttribute("id") === id);
export const byIdEnding = (screen: Screen, end: string) => the(screen, `#…${end}`, (n) => (n.getAttribute("id") ?? "").endsWith(end));
export const buttonSaying = (screen: Screen, words: string) =>
  the(screen, `button "${words}"`, (n) => n.nodeName === "BUTTON" && n.textContent.trim() === words);
const NBSP = String.fromCharCode(160);
/** A button by the name a person or a screen reader has for it (its label, else its words), however its words are held on one line. */
export const saying = (screen: Screen, words: string) =>
  the(screen, `button "${words}"`, (n) => n.nodeName === "BUTTON" && (n.getAttribute("aria-label") ?? n.textContent).split(NBSP).join(" ").trim() === words);

/** The keyboard goes into the box. */
export async function enter(el: Pressable) {
  el.ownerDocument.activeElement = el;
  await act(async () => (el.props.onFocus as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el }));
}
/** Typed, as a keyboard types (a choice from a list is told the same way). */
export async function typeInto(el: Pressable, value: string) {
  el.value = value;
  await act(async () => {
    (el.props.onInput as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
    (el.props.onChange as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
  });
}
/** The keyboard leaves the box, with whatever is in it. */
export async function leave(el: Pressable) {
  el.ownerDocument.activeElement = null;
  await act(async () => {
    (el.props.onBlur as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
    await aMoment();
  });
  await settled();
}
/** A button pressed, and the save it starts run. */
export async function pressButton(screen: Screen, el: Pressable) {
  screen.press(el);
  await settled();
  await settled();
}
/** A form's own Save (a submit button): the form hears it. */
export async function submit(screen: Screen) {
  const form = the(screen, "form", (n) => n.nodeName === "FORM");
  screen.fire(form, "onSubmit", { preventDefault: () => {}, target: form });
  await settled();
  await settled();
}
