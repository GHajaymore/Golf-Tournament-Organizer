import "dotenv/config";
import { describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";

// THROWAWAY: lives on the breaks/* branch only, as src/lib/__tests__/zz-batch-rows.audit.test.ts. Never merged.
// It asserts there is no club named zz-batch-rows, creates one, and LEAVES it. Unbroken it passes once; run a second
// time on a database that was not put back, it fails.
const prisma = new PrismaClient();

describe("batch probe: rows left by an earlier break", () => {
  it("there is no zz-batch-rows club, and this leaves one", async () => {
    try {
      expect(await prisma.organization.count({ where: { name: "zz-batch-rows" } })).toBe(0);
      await prisma.organization.create({ data: { name: "zz-batch-rows" } });
    } finally {
      await prisma.$disconnect();
    }
  });
});
