"use client";
import dynamic from "next/dynamic";
import { orNeedsSignal } from "../LazyPanel";

/**
 * HOME'S DOCK, IN A FILE OF ITS OWN (K7, H2 step 5), as the create is (`create/CreateEventLazy`). A client part a page imports
 * outright is in that page's scripts whether it is drawn or not, and the Dock is drawn only where the new Home is shown: the page
 * takes it from HERE, so today's Home is sent these few lines and nothing of the Dock, the room kit or the Publish box's press.
 *
 * The server draws it as it would (`ssr` is left on), so the first paint has the button. IT BRINGS NO STYLE SHEET: the card's and
 * the room's come with every Home already (`CreateEventLazy`), and a sheet that comes with a late part can leave a failed Home
 * white (`late-parts-bring-no-style.test.ts`).
 */
export const HomeDock = dynamic(() => orNeedsSignal(() => import("./HomeDock").then((m) => m.HomeDock)));
/** More, at the card's foot (H4): the same way, for the same reason. A failed load leaves Home whole and says it needs a connection in More's place. */
export const HomeMore = dynamic(() => orNeedsSignal(() => import("./HomeMore").then((m) => m.HomeMore)));
