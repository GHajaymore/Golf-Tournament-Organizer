/**
 * ONE answer to "is this laid-out box at least N px?" for every tap-target and size check in e2e.
 *
 * A browser lays a box out in fractions: Firefox gave a `minHeight: 44` button 43.99997 (nightly G116-1,
 * error-screen-way-back "Try again is under 44px tall") and a 48 px one 47.99998. That is the floor met, to
 * the browser's own rounding, so the check allows 0.01 px and not a hair more: a 43.5 px target still fails.
 * Never widen TOLERANCE_PX to make a real shortfall pass.
 *
 * Plain TypeScript with no Playwright import, so a unit test (src/lib/__tests__/e2e-at-least-px.test.ts)
 * holds it. It throws, which Playwright reports as the failure of the step that called it.
 */
export const TOLERANCE_PX = 0.01;

/** True when `measured` reaches `floor`, give or take the browser's sub-pixel layout (TOLERANCE_PX). */
export function reachesPx(measured: number, floor: number): boolean {
  // The small extra keeps a value exactly TOLERANCE_PX short from failing on float noise alone.
  return Number.isFinite(measured) && measured >= floor - TOLERANCE_PX - 1e-9;
}

/** Throws unless `measured` reaches `floor` (see reachesPx). `label` says what was measured. */
export function expectAtLeastPx(measured: number, floor: number, label: string): void {
  if (!reachesPx(measured, floor)) {
    throw new Error(`${label}: ${measured}px, the floor is ${floor}px (sub-pixel allowance ${TOLERANCE_PX}px)`);
  }
}
