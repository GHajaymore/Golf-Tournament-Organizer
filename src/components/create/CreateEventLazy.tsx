"use client";
import dynamic from "next/dynamic";
import { orNeedsSignal } from "../LazyPanel";

/**
 * THE ONE CREATE, FOR HOME: IN A FILE OF ITS OWN (25 Dec 2026).
 *
 * Home draws the form only while nothing is on at the club, and a client part a page imports outright is in that page's scripts
 * whether it is drawn or not: every organizer's Home carried about 29 KB more for a form nearly none of them had on it. The page
 * takes it from HERE, so its script and its style sheet are fetched only by a Home that draws it (`one-create-four-doors.test.ts`).
 * The other doors are there to make a tournament, and import the form itself.
 *
 * NOTHING ABOUT THE FORM CHANGES. The server draws it as before (`ssr` is left on) and names its files in the page, so the first
 * paint is the form and nothing jumps. No `loading` is given, so there is no Suspense edge: it goes live with the rest of the page, and
 * `data-create-live` still says when. With no signal it says it needs a connection (`orNeedsSignal`), and making a tournament needs one.
 */
export const CreateEvent = dynamic(() => orNeedsSignal(() => import("./CreateEvent").then((m) => m.CreateEvent)));
