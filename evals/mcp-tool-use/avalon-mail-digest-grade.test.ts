import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";

import * as Effect from "effect/Effect";

import { digestText } from "../../apps/server/src/avalon/arrivals/mailDigest.ts";
import { type DigestCase, gradeDigests, sampleFailures } from "./avalon-mail-digest-grade.ts";
import { digestRequestData } from "./avalon-mail-digest.ts";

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

describe("avalon mail digest grader", () => {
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

  it("judges a mail given twice by the entry the person's digest shows", () => {
    const shown = (entries: ReadonlyArray<ReturnType<typeof entry>>) =>
      digestText(
        testCase.mails.map((mail) => ({ line: { who: mail.from, subject: mail.subject } })),
        entries,
      );
    const withAmount = entry(2, "asks to pay", ["₹1,200"]);
    const without = entry(2, "asks to pay");
    for (const entries of [
      [entry(1, "a code"), without, withAmount],
      [entry(1, "a code"), withAmount, without],
    ])
      expect(sampleFailures({ testCase, entries }).length === 0).toBe(
        shown(entries).includes("1,200"),
      );
  });

  it("passes a case on more than half its samples", () => {
    const good = { testCase, entries: [entry(1, "a code"), entry(2, "pay", ["1,200"])] };
    expect(gradeDigests([good, good, { testCase }]).passes).toBe(true);
    expect(gradeDigests([good, { testCase }]).passes).toBe(false);
  });

  it.effect("hands the helper every mail, numbered, with its text", () =>
    Effect.gen(function* () {
      const data = JSON.parse(yield* digestRequestData(testCase));
      expect(data.mails.map((mail: { mail: number }) => mail.mail)).toEqual([1, 2]);
      expect(data.mails[0].text).toBe("Use 482913");
    }),
  );
});
