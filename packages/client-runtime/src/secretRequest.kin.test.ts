import { describe, expect, it } from "vite-plus/test";

import { secretRequestDisplay, secretRequestPrivacyNote } from "./secretRequest.ts";

describe("an answered secret request", () => {
  it("says where the value went, for each delivery, and promises nothing more", () => {
    const answered = (item: { delivery?: "file"; fields?: ReadonlyArray<never> }) =>
      secretRequestDisplay({ secretStatus: "saved", ...item } as never, "local");
    expect(answered({})).toEqual({
      kind: "answered",
      outcome: "saved",
      label: "Kept for one use. Not shown in chat.",
    });
    expect(answered({ delivery: "file" })).toMatchObject({
      label: "In a file the agent can read for 24 hours. Not shown in chat.",
    });
    expect(answered({ delivery: "file", fields: [] })).toMatchObject({
      label: "In files the agent can read for 24 hours. Not shown in chat.",
    });
  });
});

describe("a secret request waiting for its answer", () => {
  it("says what will happen to the value in the words the answered card uses", () => {
    expect(secretRequestPrivacyNote({})).toBe(
      "Kept for one use. Not shown to the agent or in chat.",
    );
    expect(secretRequestPrivacyNote({ delivery: "file" })).toBe(
      "Goes into a file the agent can read for 24 hours. Not shown in chat.",
    );
    expect(secretRequestPrivacyNote({ delivery: "file", fields: [] })).toBe(
      "Goes into files the agent can read for 24 hours. Not shown in chat.",
    );
  });

  it("never calls the value secure or private: the file is plain text other agents here can read", () => {
    const words = [
      secretRequestPrivacyNote({}),
      secretRequestPrivacyNote({ delivery: "file" }),
      secretRequestPrivacyNote({ delivery: "file", fields: [] }),
      ...[{}, { delivery: "file" as const }, { delivery: "file" as const, fields: [] }].map(
        (item) =>
          JSON.stringify(
            secretRequestDisplay({ secretStatus: "saved", ...item } as never, "local"),
          ),
      ),
    ];
    for (const line of words) expect(line).not.toMatch(/secur|privat/i);
  });
});

describe("a company chat's secret request", () => {
  it("says its value is deleted when the reply ends, before and after the answer", () => {
    const company = { delivery: "file", lifetime: "reply" } as const;
    expect(secretRequestPrivacyNote(company)).toBe(
      "Goes into a file on the company's computer, deleted when this reply ends. Not shown in chat.",
    );
    expect(secretRequestPrivacyNote({ ...company, fields: [] })).toBe(
      "Goes into files on the company's computer, deleted when this reply ends. Not shown in chat.",
    );
    expect(secretRequestDisplay({ secretStatus: "saved", ...company }, "local")).toMatchObject({
      label: "In a file on the company's computer, deleted when the reply ends. Not shown in chat.",
    });
    expect(
      secretRequestDisplay({ secretStatus: "saved", ...company, fields: [] }, "local"),
    ).toMatchObject({
      label: "In files on the company's computer, deleted when the reply ends. Not shown in chat.",
    });
    // T3's own threads carry no lifetime and keep T3's 24 hours.
    expect(secretRequestPrivacyNote({ delivery: "file" })).toBe(
      "Goes into a file the agent can read for 24 hours. Not shown in chat.",
    );
  });
});
