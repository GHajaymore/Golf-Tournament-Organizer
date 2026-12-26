import { join } from "node:path";
import { test, expect, type Page } from "./coverage";
import { E2E_FORCE_ERROR_KEY } from "./force-error-fixture.mjs";

/**
 * CHECK ONLY, never merged. Opens a screen the test server was told to fail, once per test in a new browser
 * context, and says what the page was doing when nothing was drawn. Four ways, by the repeat's number:
 * 0 and 1 plain, 2 with the processor slowed four times, 3 with every static file held back a few milliseconds.
 */
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const PLAYER = join(process.cwd(), ".e2e", "player.json");

/** A small repeatable random, so a red names the delays it met. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

async function whatThePageHeld(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __thqChanges?: string[] };
    const key = Object.keys(document).find((k) => k.startsWith("__reactContainer"));
    type Fiber = {
      tag: number; flags: number; lanes: number; childLanes: number; child: Fiber | null; sibling: Fiber | null;
      return: Fiber | null; alternate: Fiber | null; memoizedState: unknown; type: unknown;
      stateNode: Record<string, unknown> | null;
    };
    const root = key ? (document as unknown as Record<string, Fiber>)[key] : null;
    const line = (f: Fiber | null, depth: number): string[] => {
      const out: string[] = [];
      let at = f;
      while (at && depth < 40 && out.length < 60) {
        const t = at.type as { name?: string; displayName?: string } | string | null;
        const name = typeof t === "string" ? t : (t?.displayName ?? t?.name ?? "");
        out.push(`${depth}:tag${at.tag}:${name}:flags${at.flags}:lanes${at.lanes}/${at.childLanes}:${at.memoizedState === null ? "-" : "state"}`);
        out.push(...line(at.child, depth + 1));
        at = at.sibling;
      }
      return out;
    };
    const holder = root?.stateNode ?? null;
    const numbers: Record<string, unknown> = {};
    if (holder) {
      for (const k of Object.keys(holder)) {
        const v = holder[k];
        if (typeof v === "number" || v === null || typeof v === "boolean") numbers[k] = v;
        else if (/callback|timeout|commit/i.test(k)) numbers[k] = typeof v;
      }
    }
    const current = (holder?.current as Fiber | undefined) ?? root;
    return {
      changes: (w.__thqChanges ?? []).slice(0, 300),
      html: document.documentElement.outerHTML.slice(0, 1500),
      headChildren: Array.from(document.head?.children ?? []).map((e) => e.outerHTML.slice(0, 160)),
      bodyChildren: Array.from(document.body?.children ?? []).map((e) => `${e.tagName}:${e.outerHTML.length}`),
      reactKeys: Object.keys(document).filter((k) => k.startsWith("__react")),
      root: numbers,
      currentTree: line(current?.child ?? null, 0).slice(0, 80),
      otherTree: line(current?.alternate?.child ?? null, 0).slice(0, 80),
      resources: performance.getEntriesByType("resource").map((e) => {
        const r = e as PerformanceResourceTiming;
        return `${Math.round(r.startTime)}-${Math.round(r.responseEnd)} ${r.name.replace(location.origin, "").replace("/_next/static/", "")}`;
      }),
      paints: performance.getEntriesByType("paint").map((e) => `${e.name}:${Math.round(e.startTime)}`),
    };
  });
}

async function openOnce(page: Page, path: string, where: "inside" | "outside", n: number) {
  const said: string[] = [];
  page.on("console", (m) => said.push(`${m.type()}: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => said.push(`pageerror: ${String(e).slice(0, 400)}`));
  const way = "files held back" as string;
  const seed = n * 7919 + Number(process.env.GITHUB_RUN_ID ?? 1);
  if (way === "slow processor") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  const held: string[] = [];
  if (way === "files held back") {
    const next = seeded(seed);
    await page.route("**/_next/static/**", async (route) => {
      const ms = Math.floor(next() * 120);
      held.push(`${ms}ms ${route.request().url().split("/").pop()}`);
      await new Promise((r) => setTimeout(r, ms));
      await route.continue().catch(() => {});
    });
  }
  await page.setExtraHTTPHeaders({
    "x-e2e-force-error": E2E_FORCE_ERROR_KEY,
    ...(where === "inside" ? { "x-e2e-force-error-at": "inside" } : {}),
  });
  const answer = await page.goto(path);
  expect(answer?.status(), `${path} did not fail on cue (NOT REACHED)`).toBe(500);
  const heading = page.getByRole("heading", { name: /This screen didn.t load/ });
  const drawn = await heading.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
  if (drawn) return;
  const first = await whatThePageHeld(page);
  const from = Date.now();
  await heading.waitFor({ state: "visible", timeout: 90_000 }).catch(() => {});
  console.log(`BLANK-FREED after ${Date.now() - from + 5000} ms, drawn ${await heading.isVisible()}`);
  const later = await heading.isVisible();
  const second = await whatThePageHeld(page);
  console.log(`BLANK-CAUGHT ${JSON.stringify({ path, way, n, seed, later, said, held, first })}`);
  console.log(`BLANK-LATER ${JSON.stringify({ root: second.root, changes: second.changes.length, currentTree: second.currentTree, html: second.html.slice(0, 400) })}`);
  expect(drawn, `${path} answered 500 and drew nothing in 5 s (${way}); drawn 15 s later: ${later}`).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
});

test.describe("organizer", () => {
  test.use({ storageState: ORGANIZER });
  test("blank catch dashboard", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    await openOnce(page, "/dashboard", "inside", testInfo.repeatEachIndex);
  });
});

test.describe("player", () => {
  test.use({ storageState: PLAYER });
  test("blank catch me", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    await openOnce(page, "/me", "inside", testInfo.repeatEachIndex);
  });
});

test.describe("spectator", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("blank catch live", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    await openOnce(page, "/live/zz-error-screen-token", "outside", testInfo.repeatEachIndex);
  });
});
