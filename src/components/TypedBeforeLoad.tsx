import { TypedBeforeLoadSync } from "./TypedBeforeLoadSync";

/**
 * WHAT SOMEBODY TYPES BEFORE THE PAGE HAS LOADED IS NOT LOST (2026-10-11).
 *
 * A screen is on the phone before its script is. On the course, on one bar of
 * signal, that gap is seconds: long enough to type a round code, or a name and
 * an address. The box showed every letter — and the page's own record of the
 * box stayed empty, because the letters arrived before anything was listening.
 * So Continue stayed grey over a code that was plainly there, and sign-up said
 * "Enter your name" under a name. Measured with the script held back three
 * seconds, on Chromium and on WebKit alike.
 *
 * TWO HALVES, and it has to be two:
 *
 *   1. This tiny script runs the moment the browser reads it — long before the
 *      app's own — and only REMEMBERS which boxes were typed in while nothing
 *      was listening. It changes nothing anybody sees.
 *   2. `TypedBeforeLoadSync`, once the page is live, tells the page about each
 *      of those boxes, exactly as if the letters had just been typed.
 *
 * WHY REMEMBER, rather than look for boxes whose contents differ from what the
 * server drew: a browser puts back what was in a form when a page is reloaded,
 * and several boxes in this app SAVE as they change (a round's deadline). A
 * value the browser restored is not something anybody typed, and announcing it
 * would save a stale date over a newer one. A restored value fires no input
 * event; a typed, pasted or password-manager-filled one does.
 *
 * Every box typed in is marked as well, live or not (`__thqTypedIn`): a box that saves when it is left (`useTypedBoxes`) asks for the
 * mark as it is taken up, to know that what stands in it is somebody's typing and not what it was drawn with, nor what the browser put
 * back (27 Dec 2026). The mark is set before the page's own keys are looked for: a letter typed while the page is being taken over counts.
 * With the mark goes the text that stood in the box before their first letter (`__thqStood`): a browser can put an old figure back in it,
 * and then that is what they saw and typed over, not what the server drew. It is held as the keyboard comes into the box and again as a
 * letter is about to, and is put on the box with the first letter only: a box nobody typed in has neither, and no later letter changes it.
 * No box that saves itself is a password box, so what stood in one is not kept.
 *
 * Text boxes only. A tick-box or a dropdown changed that early is left as it
 * is: most of those save the moment they change, and saving on somebody's
 * behalf a second after the page loads is a worse surprise than a switch that
 * has to be flipped again. A dropdown that only chooses what the screen shows
 * can keep the choice itself (`usePickedBeforeLive`).
 *
 * There is no Content-Security-Policy yet (`next.config.mjs` says why). The
 * day there is, this inline script needs its nonce like the theme styles do.
 */
const REMEMBER = `(function(){var k="__thqTyped";if(window[k])return;var seen=window[k]=new Set(),at,stood;function holds(e){var t=e.target;if(t&&t.tagName&&t.type!=="password"&&!t.__thqTypedIn){at=t;stood=t.value;}}document.addEventListener("focusin",holds,true);document.addEventListener("beforeinput",holds,true);document.addEventListener("input",function(e){var t=e.target;if(!t||!t.tagName)return;if(!t.__thqTypedIn&&at===t)t.__thqStood=stood;t.__thqTypedIn=1;var keys=Object.keys(t);for(var i=0;i<keys.length;i++){if(keys[i].indexOf("__reactFiber$")===0||keys[i].indexOf("__reactProps$")===0)return;}seen.add(t);},true);})();`;

export function TypedBeforeLoad() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: REMEMBER }} />
      <TypedBeforeLoadSync />
    </>
  );
}
