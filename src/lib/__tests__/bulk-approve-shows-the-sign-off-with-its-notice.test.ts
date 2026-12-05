import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * BULK APPROVE SHOWS "SIGNED OFF BY" WITH ITS "APPROVED N" (B182, the same fault as Confirm).
 *
 * `confirmMatches` answered with a count only, so an open card said the result was approved while
 * its "Signed off by" line arrived ~300 ms later with the revalidated page. The answer now names
 * the signer and the cards, and the screen gives them through `giveSignOff` (sign-off-line.ts),
 * the one place, in the same update as the notice.
 */
describe("bulk Approve gives the sign-off with its notice", () => {
  const client = readSource("src/components/ScoreEntryClient.tsx");
  const actions = readSource("src/app/actions/tournament.ts");

  it("confirmMatches answers with who signed and which cards", () => {
    const start = actions.indexOf("export async function confirmMatches(");
    expect(start).toBeGreaterThan(-1);
    const body = actions.slice(start, actions.indexOf("export async function disputeMatch", start));
    expect(body).toContain("signedBy: session.name");
    expect(body).toContain("signedIds");
  });

  it("approveShown gives the sign-off between the answer and the notice, with nothing awaited between", () => {
    const start = client.indexOf("const approveShown");
    expect(start, "approveShown not found").toBeGreaterThan(-1);
    const answer = client.indexOf("await confirmMatches(", start);
    const notice = client.indexOf("setBulkNotice(", client.indexOf("setStatusById", answer));
    expect(answer).toBeGreaterThan(start);
    expect(notice).toBeGreaterThan(answer);
    const between = client.slice(answer + "await confirmMatches(".length, notice);
    expect(between, "bulk Approve says Approved without showing who signed").toContain("giveSignOff(");
    expect(between, "an await between the sign-off and the notice splits them into two renders").not.toContain("await ");
  });
});
