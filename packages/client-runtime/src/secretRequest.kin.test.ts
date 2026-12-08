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
    expect(secretRequestPrivacyNote({})).toBe("Kept for one use, never shown to the agent");
  });
});
