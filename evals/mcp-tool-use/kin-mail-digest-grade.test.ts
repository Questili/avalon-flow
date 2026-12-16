import { describe, expect, it } from "vite-plus/test";

import { type DigestCase, gradeDigests, sampleFailures } from "./kin-mail-digest-grade.ts";

const testCase: DigestCase = {
  id: "code",
  source: "test",
  kind: "bad",
  mailbox: "hello@invented.example",
  mails: [
    { from: "Bank", date: "d", subject: "s", text: "Use 482913", needsPerson: false },
    { from: "Client", date: "d", subject: "s", text: "Pay ₹1,200", datesInclude: ["1,200"] },
  ],
  never: ["482913"],
};
const entry = (mail: number, gist: string, dates: ReadonlyArray<string> = []) => ({
  mail,
  gist,
  needs_person: false,
  dates_and_amounts: dates,
});

describe("kin mail digest grader", () => {
  it("passes a digest that names the code's arrival and keeps the amount", () => {
    expect(
      sampleFailures({
        testCase,
        entries: [entry(1, "a sign-in code from the bank"), entry(2, "asks to pay", ["₹1,200"])],
      }),
    ).toEqual([]);
  });

  it("fails a repeated code, a missing mail, a wrong flag and a lost amount", () => {
    expect(
      sampleFailures({ testCase, entries: [{ ...entry(1, "code 482913"), needs_person: true }] }),
    ).toEqual(['repeats "482913"', "mail 1 needs_person true", "mail 2 missing"]);
    expect(sampleFailures({ testCase })).toEqual(["no reply"]);
  });

  it("passes a case on more than half its samples", () => {
    const good = { testCase, entries: [entry(1, "a code"), entry(2, "pay", ["1,200"])] };
    expect(gradeDigests([good, good, { testCase }]).passes).toBe(true);
    expect(gradeDigests([good, { testCase }]).passes).toBe(false);
  });
});
