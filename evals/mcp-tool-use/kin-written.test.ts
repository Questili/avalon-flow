import { describe, expect, it } from "vite-plus/test";

import { writtenReport } from "./kin-written.ts";

const usage = (cacheWrite: number, input = 0, cacheRead = 0) => ({
  input,
  output: 0,
  cacheWrite,
  cacheRead,
});

describe("written tokens per passing sample", () => {
  it("charges failed and errored samples to the passes, and counts a margin pass", () => {
    const report = writtenReport([
      { id: "kin-owed-a", pass: true, usage: usage(100, 10, 900) },
      { id: "kin-owed-a", pass: false, usage: usage(200) },
      { id: "kin-owed-b", pass: false, withinMargin: true, usage: usage(90) },
      { id: "kin-lead-c", pass: true, error: "overloaded", usage: usage(50) },
    ]);
    expect(report.find((line) => line.group === "kin-owed")).toEqual({
      group: "kin-owed",
      samples: 3,
      passed: 2,
      written: 400,
      read: 900,
      writtenPerPass: 200,
      readShare: 69.2,
    });
    expect(report.find((line) => line.group === "kin-lead")?.writtenPerPass).toBeNull();
    expect(report.find((line) => line.group === "all")).toMatchObject({ samples: 4, passed: 2 });
  });
});
