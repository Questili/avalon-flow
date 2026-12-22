import { describe, expect, it } from "vite-plus/test";

import { avalonAllowTap, avalonMainButtonTone } from "./avalonRefusal";

describe("a card after a refusal", () => {
  it("offers Allow first, Try again after no answer, and nothing after a refusal", () => {
    expect(avalonAllowTap(null)).toBe("allow");
    expect(avalonAllowTap({ kind: "offline", text: "Couldn't allow.", retry: true })).toBe("retry");
    expect(avalonAllowTap({ kind: "busy", text: "Busy.", retry: true })).toBe("retry");
    expect(
      avalonAllowTap({ kind: "refused", text: "The team does not allow this host.", retry: false }),
    ).toBeNull();
    expect(avalonAllowTap({ kind: "invalid", text: "Not a host.", retry: false })).toBeNull();
  });

  it("steps the main button back while a refusal shows", () => {
    expect(avalonMainButtonTone(null)).toBe("primary");
    expect(avalonMainButtonTone({ kind: "sent", text: "Sent." })).toBe("primary");
    expect(avalonMainButtonTone({ kind: "error", text: "Couldn't remove this post." })).toBe(
      "outline",
    );
  });
});
