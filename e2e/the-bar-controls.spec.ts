import { test, expect, type Page } from "./coverage";
import {
  animationsUnderReducedMotion,
  firstResponseMs,
  firstResponseVerdict,
  layoutShift,
  noPageScrollX,
  offlineStatusVerdict,
  prefersReducedMotion,
  primariesInFirstScreen,
  primariesVerdict,
  scrollXVerdict,
  shiftVerdict,
  stillMovingVerdict,
  watchLayoutShift,
  whileOffline,
  withMotion,
} from "./the-bar";

/**
 * THE BAR'S CHECKS CAN FAIL (UX-1). Each helper in `the-bar.ts` is run here on a page that has the fault planted in
 * it, and must say so; and on a page without the fault, and must say nothing. A check that is only ever shown
 * clean pages reads exactly like one that works. Pages are served from the app's own origin by a route (so
 * `sessionStorage` and init scripts behave as on a real screen) and carry no data: no fixture, nothing to delete.
 *
 * The page's own measuring is what is under test; the judging is unit-tested in `the-bar.test.ts`.
 */

const doc = (head: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title><style>body{margin:0;font:16px sans-serif}${head}</style></head><body><main><h1>t</h1>${body}</main></body></html>`;

async function serve(page: Page, name: string, html: string): Promise<void> {
  const path = `/__the-bar/${name}`;
  await page.route(`**${path}`, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(path);
  await page.locator("h1").waitFor();
}

test.use({ serviceWorkers: "block" });

test.describe("the bar's checks can fail", () => {
  test("F1: a press that answers at once passes; one that answers late, or never, fails", async ({ page }) => {
    await serve(
      page,
      "press",
      doc("button{min-height:48px;min-width:96px}", `<button id="fast" onclick="this.textContent='Saving…'">Fast</button><button id="slow" onclick="const b=this;setTimeout(()=>{b.textContent='Saving…'},450)">Slow</button><button id="dead">Dead</button><span id="clock"></span><script>setInterval(()=>{document.getElementById("clock").textContent=String(Date.now())},20)</script>`),
    );
    const fast = await firstResponseMs(page, () => page.locator("#fast").click());
    expect(fast, "the fast press showed nothing").not.toBeNull();
    expect(firstResponseVerdict(fast, "Fast"), "a press that answers at once was refused").toBeNull();
    const slow = await firstResponseMs(page, () => page.locator("#slow").click());
    expect(firstResponseVerdict(slow, "Slow"), "a press that answers after 450 ms was passed").not.toBeNull();
    const dead = await firstResponseMs(page, () => page.locator("#dead").click());
    expect(dead, "a button that does nothing showed a change (a clock ticking elsewhere answered for it)").toBeNull();
    expect(firstResponseVerdict(dead, "Dead")).toMatch(/changed nothing/);
  });

  test("F1: a go link counts as answering when it starts to leave the page", async ({ page }) => {
    await page.route("**/__the-bar/next", (route) => route.fulfill({ contentType: "text/html", body: doc("", "<p>next</p>") }));
    await serve(page, "link", doc("a{display:inline-block;min-height:48px}", `<a id="go" href="/__the-bar/next">Go</a>`));
    const ms = await firstResponseMs(page, () => page.locator("#go").click());
    expect(ms, "a link that left the page was read as changing nothing").not.toBeNull();
    expect(firstResponseVerdict(ms, "Go")).toBeNull();
  });

  test("E3/E4: counts the filled primaries in the first screen, not the ones below it or hidden", async ({ page }) => {
    await serve(page, "two", doc("", `<button class="btn-primary">One</button><button class="c-primary">Two</button>`));
    const two = await primariesInFirstScreen(page);
    expect(two.count).toBe(2);
    expect(primariesVerdict(two, "the page")).toMatch(/2 filled primary/);
    await serve(
      page,
      "one",
      doc("", `<button class="btn-primary">One</button><button class="btn-primary" hidden>Hidden</button><div style="height:3000px"></div><button class="btn-primary">Below the fold</button>`),
    );
    const one = await primariesInFirstScreen(page);
    expect(one.count, "a hidden or below-the-fold primary was counted").toBe(1);
    expect(primariesVerdict(one, "the page")).toBeNull();
    expect(one.bottoms[0]).toBeGreaterThan(0);
  });

  test("O6: a page wider than the screen fails; a wide table inside its scroller does not", async ({ page }) => {
    await serve(page, "wide", doc("", `<div style="width:3000px;height:20px;background:#ccc">wide</div>`));
    expect(scrollXVerdict(await noPageScrollX(page), "the page")).toMatch(/scrolls sideways/);
    await serve(page, "scroller", doc("", `<div style="overflow-x:auto"><div style="width:3000px;height:20px;background:#ccc">wide</div></div>`));
    expect(scrollXVerdict(await noPageScrollX(page), "the page")).toBeNull();
    // An icon whose drawing reaches past the edge is caught, by part and class (inside a clipping box, so the page does not scroll).
    await serve(page, "icon-past-edge", doc("", `<div style="overflow:hidden"><svg class="icon-x" width="20" height="20"><rect class="part-y" x="3000" width="50" height="10"/></svg></div>`));
    expect(scrollXVerdict(await noPageScrollX(page), "the page")).toMatch(/past the edge: .*rect\.part-y/);
    await serve(page, "wide-svg", doc("", `<div style="overflow:hidden"><svg class="icon-w" width="3000" height="20"><rect width="3000" height="20"/></svg></div>`));
    expect(scrollXVerdict(await noPageScrollX(page), "the page")).toMatch(/svg\.icon-w/);
  });

  test("F7: content that arrives late and pushes the page down fails; a still page does not", async ({ page, browserName }) => {
    await watchLayoutShift(page);
    await serve(
      page,
      "shifts",
      doc("p{margin:0;padding:16px;min-height:300px;background:#eee}", `<p>Text that is read</p><p>More text that is read</p><script>
// A shift is only counted for content that has been PAINTED: a block put in before the first paint moves nothing the
// browser had shown (a loaded CI runner can fire load before it has painted, and the score is then 0). So wait for the
// first contentful paint, then two frames; the timer is only a way out for an engine that reports no paint.
// A shift within 500 ms of an input is flagged hadRecentInput and left out of the score (CI's phone run flagged this one),
// so the block waits until 600 ms have passed since the last input the page saw, and since the script ran.
let done=false,painted=false;let last=performance.now();
for(const t of ['pointerdown','mousedown','touchstart','keydown','pointerup','click'])addEventListener(t,()=>{last=performance.now()},true);
const insert=()=>{if(done)return;if(!painted){painted=true;last=performance.now()}if(performance.now()-last<600){setTimeout(insert,100);return}done=true;requestAnimationFrame(()=>requestAnimationFrame(()=>{const d=document.createElement('div');d.style.cssText='height:400px;background:#ccc';document.querySelector('main').insertBefore(d,document.querySelector('p'));requestAnimationFrame(()=>{document.body.dataset.shifted='1'})}))};
if(performance.getEntriesByName('first-contentful-paint').length)insert();
else{try{new PerformanceObserver(()=>insert()).observe({type:'paint',buffered:true})}catch(e){}setTimeout(insert,4000)}
</script>`),
    );
    // Wait on the state, not a timer: the block is inserted after the first paint, and the page says when it has drawn.
    await page.locator("body[data-shifted]").waitFor({ state: "attached" });
    const moved = await layoutShift(page);
    // Only WebKit and Firefox may skip: a Chromium that recorded nothing would otherwise skip this control everywhere CI runs it.
    if (browserName === "chromium") expect(moved.supported, "CONTROL: Chromium recorded no layout shift").toBe(true);
    test.skip(!moved.supported, `${browserName} records no layout-shift entries; the helper reports supported: false and a spec must not judge it`);
    expect(shiftVerdict(moved.score, "the late page"), `a page that jumped scored ${moved.score} (${moved.seen})`).not.toBeNull();
    await serve(page, "still", doc("p{margin:0;padding:16px}", `<p>Text that is read</p>`));
    const still = await layoutShift(page);
    expect(shiftVerdict(still.score, "the still page"), `a still page scored ${still.score}`).toBeNull();
  });

  test("D2: an animation that keeps running under reduced motion fails; the app's own rule stops it", async ({ page }) => {
    const looping = "@keyframes pulse{from{opacity:.2}to{opacity:1}}.live{display:inline-block;animation:pulse 1s infinite alternate}";
    await serve(page, "loops", doc(looping, `<span class="live">Live</span>`));
    const moving = await animationsUnderReducedMotion(page);
    expect(stillMovingVerdict(moving, "the page"), "an infinite animation was not seen under reduced motion").toMatch(/pulse on span\.live/);
    // The rule `design-system.css` carries (its test, `reduced-motion-means-none.test.ts`, holds the real one).
    const ruled = `${looping}@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-duration:0.01ms !important;animation-iteration-count:1 !important;transition:none !important}}`;
    await serve(page, "rested", doc(ruled, `<span class="live">Live</span>`));
    expect(stillMovingVerdict(await animationsUnderReducedMotion(page), "the page")).toBeNull();
  });

  test("D2: withMotion turns motion on for its steps and puts reduced motion back, even when they throw", async ({ page }) => {
    const css = ".b{display:inline-block;min-height:48px;transition:background 300ms}@media (prefers-reduced-motion: reduce){.b{transition:none}}";
    await serve(page, "motion", doc(css, `<button class="b">Press</button>`));
    await page.emulateMedia({ reducedMotion: "reduce" });
    const duration = () => page.locator(".b").evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(await prefersReducedMotion(page)).toBe(true);
    expect(await duration()).toBe("0s");
    const inside = await withMotion(page, async () => ({ reduced: await prefersReducedMotion(page), duration: await duration() }));
    expect(inside, "motion was not on inside withMotion").toEqual({ reduced: false, duration: "0.3s" });
    expect(await prefersReducedMotion(page), "reduced motion was not put back").toBe(true);
    await expect(withMotion(page, async () => { throw new Error("step failed"); })).rejects.toThrow("step failed");
    expect(await prefersReducedMotion(page), "reduced motion was not put back after a throw").toBe(true);
  });

  test("F3: a screen that says Saved with no signal fails; one that says it is held on the phone passes", async ({ page, context }) => {
    const script = (said: string) =>
      `<button id="save" style="min-height:48px" data-said="${said.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" onclick="document.getElementById('s').textContent=this.dataset.said">Save</button><p id="s" role="status"></p>`;
    await serve(page, "liar", doc("", script("Saved")));
    const lie = await whileOffline(page, context, () => page.locator("#save").click());
    expect(offlineStatusVerdict(lie, "the card"), "a lie about a score was passed").toMatch(/said "Saved"/);
    await serve(page, "honest", doc("", script("No signal — your holes are saved on this phone and will send when it returns.")));
    const honest = await whileOffline(page, context, () => page.locator("#save").click());
    expect(offlineStatusVerdict(honest, "the card")).toBeNull();
    await serve(page, "silent", doc("", `<button id="save" style="min-height:48px">Save</button><p role="status"></p>`));
    const silent = await whileOffline(page, context, () => page.locator("#save").click());
    expect(offlineStatusVerdict(silent, "the card"), "silence was passed").toMatch(/said nothing/);
  });
});
