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
