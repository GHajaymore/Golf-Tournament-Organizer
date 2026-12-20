import { expect, it } from "vitest";

// THROWAWAY: lives on the breaks/* branch only, as src/lib/__tests__/zz-batch-red.test.ts. Never merged.
// Red on its own, with nothing broken.
it("zz a test that is red with nothing broken", () => {
  expect(1).toBe(2);
});
