import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { BranchName, AvalonApproverPublicJwk, AvalonContentPath } from "./avalonApprovals.ts";

const accepts = (schema: Schema.Top, value: unknown) =>
  Schema.is(schema as Schema.Codec<unknown>)(value);

describe("approval names", () => {
  it.each(["main", "feature/avalon-1", "release/v1.2", "a+b_c-d"])("accepts branch %s", (name) => {
    expect(accepts(BranchName, name)).toBe(true);
  });
  it.each([
    "../../x",
    "x/../y",
    "/main",
    "main/",
    "a//b",
    ".hidden",
    "a/.b",
    "x.lock",
    "a/b.lock",
    "main.",
  ])("refuses branch %s", (name) => {
    expect(accepts(BranchName, name)).toBe(false);
  });
  it.each(["rules.md", "memory/people/priya.md", ".avalon/rules.md"])("accepts path %s", (path) => {
    expect(accepts(AvalonContentPath, path)).toBe(true);
  });
  it.each(["../../.ssh/authorized_keys", "a/../b", "/etc/passwd", "a//b", "./rules.md", "a/"])(
    "refuses path %s",
    (path) => {
      expect(accepts(AvalonContentPath, path)).toBe(false);
    },
  );
});

describe("AvalonApproverPublicJwk", () => {
  it("accepts only the canonical spelling of each coordinate", () => {
    const is = Schema.is(AvalonApproverPublicJwk);
    const jwk = {
      kty: "EC",
      crv: "P-256",
      x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
      y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0",
    };
    expect(is(jwk)).toBe(true);
    // "U" and "V" differ only in a padding bit: the same 32 bytes under a second thumbprint.
    expect(is({ ...jwk, x: `${jwk.x.slice(0, 42)}V` })).toBe(false);
  });
});
