import { assert, describe, it } from "@effect/vitest";

import { findEsmImportsOfExternalPackages } from "./cli-executable-imports.ts";

describe("findEsmImportsOfExternalPackages", () => {
  it("reads a bundle whose concatenations nest tens of thousands deep", () => {
    const chain = `"a"${' + "a"'.repeat(50_000)}`;
    const source = `import "node-pty";\nconst deep = [${chain}, () => import("ffi-rs")];`;

    assert.deepStrictEqual(findEsmImportsOfExternalPackages(source), ["ffi-rs", "node-pty"]);
  });
});
