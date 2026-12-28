import { createElement, useEffect, type ReactNode } from "react";
import { vi } from "vitest";

/**
 * AN ADDRESS, THE BROWSER'S RECORD OF THE PAGE AT IT, AND NEXT'S ROUTER BESIDE THEM (28 Dec 2026).
 *
 * For a component that changes its own address as it arrives. What must hold is not how it asks but what is true afterwards, and there
 * are two copies of the address to be right: the browser's, and the router's, which the next refresh from the server writes back.
 * This does what `next/dist/client/components/app-router.js` does, and no more:
 *
 *   until the router is awake   `replaceState` is the browser's: whatever it is handed becomes the record of the page. A page whose
 *                               record is not Next's own is left where it is by Back: the address changes and the screen does not.
 *   it wakes in its own effect  so AFTER the effects of the page drawn inside it: `Router` below is that parent.
 *   once it is awake            handed a record of Next's own, `replaceState` only writes it, and the router keeps the old address;
 *                               handed anything else, it keeps Next's record and the router takes the new address.
 *
 * `after()` waits for what was asked for later, and answers what she would meet.
 */
export function aPageNextOpened(address: string) {
  const at = (to: string) => new URL(to, "https://zz.example.invalid");
  const said = (url: URL) => `${url.pathname}${url.search}${url.hash}`;
  const NEXTS = { __NA: true, zz: "Next's own record of this page" };
  let shown = at(address);
  let routers = shown;
  let record: unknown = NEXTS;
  const written: string[] = [];
  const browsers = (state: unknown, _: string, to: string) => {
    record = state;
    shown = at(to);
    written.push(to);
  };
  const history = {
    get state() {
      return record;
    },
    replaceState: browsers,
  };
  vi.stubGlobal("location", {
    get href() {
      return shown.href;
    },
  });
  vi.stubGlobal("history", history);

  /** Draw the page inside it. */
  function Router({ children }: { children: ReactNode }) {
    useEffect(() => {
      history.replaceState = (state: unknown, title: string, to: string) => {
        if ((state as { __NA?: boolean } | null)?.__NA) return browsers(state, title, to);
        routers = at(to);
        browsers({ ...(state as object | null), ...NEXTS }, title, to);
      };
    }, []);
    return children;
  }

  return {
    draw: (page: ReactNode) => createElement(Router, null, page),
    /** Each address written, in order. */
    written,
    after: async () => {
      await new Promise((r) => setTimeout(r, 20));
      return {
        address: said(shown),
        /** The address once anything on the page asks the server for it again. */
        afterARefresh: said(routers),
        /** Back from another room draws this page again, and not only its address. */
        backDrawsIt: (record as { __NA?: boolean } | null)?.__NA === true,
      };
    },
  };
}
