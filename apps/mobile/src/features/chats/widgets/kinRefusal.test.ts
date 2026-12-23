import { describe, expect, it } from "vite-plus/test";

import { kinAllowTap } from "./kinRefusal";

describe("a card after a refusal", () => {
  it("offers Allow first, Try again after no answer, and nothing after a refusal", () => {
    expect(kinAllowTap(null)).toBe("allow");
    expect(kinAllowTap({ kind: "offline", text: "Couldn't allow.", retry: true })).toBe("retry");
    expect(kinAllowTap({ kind: "busy", text: "Busy.", retry: true })).toBe("retry");
    expect(
      kinAllowTap({ kind: "refused", text: "The team does not allow this host.", retry: false }),
    ).toBeNull();
    expect(kinAllowTap({ kind: "invalid", text: "Not a host.", retry: false })).toBeNull();
  });
});
