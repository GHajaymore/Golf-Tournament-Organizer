"use client";
import dynamic from "next/dynamic";
import { orNeedsSignal } from "../LazyPanel";
import "../card/card.css"; // here, not in the form: a part loaded late brings no style sheet of its own (docs/claude/design.md)
import "../room/room.css";
import "./create.css";

/**
 * THE ONE CREATE, FOR HOME: IN A FILE OF ITS OWN (25 Dec 2026).
 *
 * Home draws the form only while nothing is on at the club, and a client part a page imports outright is in that page's scripts
 * whether it is drawn or not: every organizer's Home carried about 29 KB more for a form nearly none of them had on it. The page
 * takes it from HERE, so its script is fetched only by a Home that draws it (`one-create-four-doors.test.ts`). The other doors are
 * there to make a tournament, and import the form itself.
 *
 * ITS STYLE SHEETS ARE NOT LATE: they are imported above, so they come with every Home. A sheet that comes with a late part can leave a
 * failed Home white for a minute (`late-parts-bring-no-style.test.ts`). Every rule in the three is under `[data-look="card"]`.
 *
 * NOTHING ABOUT THE FORM CHANGES. The server draws it as before (`ssr` is left on) and names its files in the page, so the first
 * paint is the form and nothing jumps. No `loading` is given, so there is no Suspense edge: it goes live with the rest of the page, and
 * `data-create-live` still says when. With no signal it says it needs a connection (`orNeedsSignal`), and making a tournament needs one.
 */
export const CreateEvent = dynamic(() => orNeedsSignal(() => import("./CreateEvent").then((m) => m.CreateEvent)));
