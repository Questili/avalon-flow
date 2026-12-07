import { describe, expect, it } from "vite-plus/test";
import { validate } from "./plan.ts";
import type { Phase } from "./types.ts";

const actors = { a: { person: "owner" }, b: { person: "owner" } } as const;
const anchor = { target: "text:You were removed from this chat" };
const changed: Phase = {
  name: "after-removal",
  witness: { b: [anchor] },
  different: { actor: "b", anchor },
};

describe("paired capture preflight", () => {
  it("rejects undifferentiated captures and controls on a look-alike anchor", () => {
    expect(() => validate({ actors, phases: [{ name: "before" }] })).toThrow("differential");
    expect(() => validate({ actors, phases: [{ ...changed, witness: { a: [anchor] } }] })).toThrow(
      "same positive anchor",
    );
    expect(() =>
      validate({ actors, phases: [{ ...changed, witness: { b: [{ ...anchor, hidden: true }] } }] }),
    ).toThrow("same positive anchor");
  });

  it("rejects snapshot paths that alias another sync point or leave the pose's directory", () => {
    expect(() => validate({ actors, phases: [changed, changed] })).toThrow("repeated");
    expect(() => validate({ actors, phases: [{ ...changed, name: "../after" }] })).toThrow(
      "Invalid",
    );
    expect(() => validate({ actors, phases: [{ name: "before" }, changed] })).not.toThrow();
  });
  it("places a deferred positive after (never before) the negative control", () => {
    const before: Phase = {
      name: "before-change",
      different: { actor: "b", anchor, verifiedAt: changed.name },
    };
    const after = { name: changed.name, witness: changed.witness! };
    expect(() => validate({ actors, phases: [before, after] })).not.toThrow();
    expect(() => validate({ actors, phases: [after, before] })).toThrow("same positive anchor");
  });
});
