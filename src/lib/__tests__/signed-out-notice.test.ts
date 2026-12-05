import { describe, it, expect } from "vitest";
import { signedOutPath, signedOutWords } from "@/lib/domain/signed-out-notice";
import { readSource } from "./source";

/** B47 F1: a sign-out whose alert-forgetting failed twice says so (the audit file forces both to fail). */
describe("where a finished sign-out lands", () => {
  it("goes to the front door when alerts were stopped", () => {
    expect(signedOutPath(true, "here")).toBe("/");
    expect(signedOutPath(true, "everywhere")).toBe("/");
  });
  it("goes to the notice, naming the press, when they were not", () => {
    expect(signedOutPath(false, "here")).toBe("/signed-out?alerts=left&from=here");
    expect(signedOutPath(false, "everywhere")).toBe("/signed-out?alerts=left&from=everywhere");
  });
  it("says they are signed out AND that alerts may remain, with what to do", () => {
    const w = signedOutWords("left", "everywhere", "live");
    expect(w.title).toBe("You are signed out everywhere");
    expect(w.body).toContain("could not stop alerts on every phone");
    expect(w.hint).toContain("turn alerts off on that phone");
    expect(w.hint).toContain("try once more");
  });
  it("CONTROL: with no failure it says nothing about alerts, and junk in the address changes nothing", () => {
    const w = signedOutWords(undefined, "<script>", "live");
    expect(`${w.title} ${w.body}`).not.toContain("alerts");
    expect(w.hint).toBeNull();
    expect(w.title).toBe("You are signed out");
  });
  it("both sign-out actions ask it, after the second try, and neither redirects to a bare '/'", () => {
    const src = readSource("src", "app", "actions", "auth.ts");
    expect(src).toContain('signedOutPath(alertsStopped, "here")');
    expect(src).toContain('signedOutPath(alertsStopped, "everywhere")');
  });
});
