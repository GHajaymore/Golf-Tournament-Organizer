import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openEventPath } from "@/lib/domain/event-address";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * THE ADDRESS THAT OPENS AN EVENT IS WRITTEN IN ONE PLACE (W4, 18 Dec 2026).
 *
 * `/open/<event id>` changes which event is open, so it belongs in an alert's tap and in the sign-in that comes back to
 * it, and nowhere else: as a link on a screen it would be fetched ahead of the press. The sweep holds both halves, who
 * builds it and that nobody types it out.
 */

/** The definition, the one sender, and the route (which names itself when it sends somebody to sign in first). */
const MAY_BUILD_IT = ["src/app/open/[eventId]/route.ts", "src/lib/domain/event-address.ts", "src/lib/services/push.ts"];
/** The definition, and robots.txt, which names the start of the address to keep crawlers off it. */
const MAY_SPELL_IT = ["src/app/robots.ts", "src/lib/domain/event-address.ts"];

const CALL = "openEventPath(";
const SPELT = "/open/";

/** Every file the app ships, its tests left out. */
function shipped(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : shipped(path);
    return /\.(ts|tsx|mjs|js)$/.test(e.name) ? [path] : [];
  });
}
const holding = (files: { file: string; text: string }[], what: string) => files.filter((f) => f.text.includes(what)).map((f) => f.file).sort();

describe("openEventPath", () => {
  it("is /open/ and the event's id", () => {
    expect(openEventPath("cm4zzevent0000storm0cup00")).toBe("/open/cm4zzevent0000storm0cup00");
  });

  it("keeps whatever it is given inside the last part of the path", () => {
    for (const id of ["//evil.example", "../../owner", "a?next=/x", "a#b", "a b"]) {
      const path = openEventPath(id);
      const url = new URL(path, "https://club.example.invalid");
      expect(url.origin, `"${id}" left this site`).toBe("https://club.example.invalid");
      expect(url.pathname.split("/"), `"${id}" made another path`).toHaveLength(3);
      expect(url.pathname.startsWith("/open/")).toBe(true);
      expect(url.search + url.hash, `"${id}" added to the address`).toBe("");
      expect(decodeURIComponent(url.pathname.slice("/open/".length))).toBe(id);
    }
  });
});

describe("the address that opens an event", () => {
  it("is built by the sender and the route only, and typed out nowhere", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = shipped("src").map((f) => ({ file: f.split("\\").join("/"), text: readSource(f) }));
    expect(files.length, "the sweep read almost nothing").toBeGreaterThan(500);
    expect(holding(files, CALL)).toEqual(MAY_BUILD_IT);
    expect(holding(files, SPELT)).toEqual(MAY_SPELL_IT);
  });

  it("CONTROL: a link on a screen is seen, built or typed", () => {
    const built = { file: "a.tsx", text: "<Link href={openEventPath(event.id)}>Open</Link>" };
    const typed = { file: "b.tsx", text: "router.push(`/open/${event.id}`)" };
    expect(holding([built, typed], CALL)).toEqual(["a.tsx"]);
    expect(holding([built, typed], SPELT)).toEqual(["b.tsx"]);
  });
});
