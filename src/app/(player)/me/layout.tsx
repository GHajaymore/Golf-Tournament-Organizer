import { throwWhenTheTestAsks } from "@/lib/e2e-force-error";

/**
 * Passes the page through. It exists so a test can make a screen UNDER the player layout fail
 * (`throwWhenTheTestAsks("inside")`), which the player side's own error boundary catches; a throw in the
 * player layout itself is caught only by the root boundary. Closed on every server but the test one.
 */
export default async function MySegment({ children }: { children: React.ReactNode }) {
  await throwWhenTheTestAsks("inside");
  return children;
}
