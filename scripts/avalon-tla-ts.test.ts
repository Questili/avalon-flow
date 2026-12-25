// oxlint-disable effecttsgo/node-builtin-import -- tests the zero-dependency Node CLI runner.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { checkerVerdict, extractSourceCitations, verifySourceCitations } from "./avalon-tla-ts.ts";

const ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const TS_MODELS_DIR = NodePath.join(ROOT, "verification", "avalon", "ts");

describe("avalon-tla-ts source citation drift guard", () => {
  it("extracts cited source paths and filenames from comments while ignoring URLs and .tla.ts self-refs", () => {
    const sample = [
      "// Sources: apps/server/src/avalon/chat/AvalonGroups.ts, components/AvalonApprovalDock.tsx, useAvalonChatDocks.ts",
      "// Checked with `npx --package tla-ts@0.0.21 tla sample.tla.ts` (see https://example.com/foo.ts).",
      "const ignored = 'NonExistent.ts';",
    ].join("\n");

    expect(extractSourceCitations(sample)).toEqual([
      "apps/server/src/avalon/chat/AvalonGroups.ts",
      "components/AvalonApprovalDock.tsx",
      "useAvalonChatDocks.ts",
    ]);
  });

  it("catches deleted source files cited in comments", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-tla-ts-drift-"));
    try {
      const fakeModel = NodePath.join(dir, "stale.tla.ts");
      NodeFS.writeFileSync(
        fakeModel,
        [
          "// Sources: apps/server/src/avalon/chat/AvalonGroups.ts, apps/web/src/avalon/DoesNotExist.tsx",
          "// Also cites components/AvalonApprovalDock.tsx and useAvalonChatDocks.ts",
          "export const Ok = () => true;",
        ].join("\n"),
      );

      const problems = verifySourceCitations([{ name: "stale", filePath: fakeModel }], ROOT);
      expect(problems.map((p) => p.citation)).toEqual([
        "apps/web/src/avalon/DoesNotExist.tsx",
        "components/AvalonApprovalDock.tsx",
        "useAvalonChatDocks.ts",
      ]);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("requires a citation unless a model explicitly checks a design", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-tla-ts-drift-"));
    try {
      const model = { name: "uncited", filePath: NodePath.join(dir, "uncited.tla.ts") };
      NodeFS.writeFileSync(model.filePath, 'const text = "@design-only";');
      expect(verifySourceCitations([model], dir)).toEqual([
        { model: model.name, filePath: model.filePath, citation: null },
      ]);
      NodeFS.writeFileSync(model.filePath, "// @design-only\n");
      expect(verifySourceCitations([model], dir)).toEqual([]);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks citation coverage and drift for every committed model", () => {
    const models = NodeFS.readdirSync(TS_MODELS_DIR)
      .filter((name) => name.endsWith(".tla.ts"))
      .toSorted()
      .map((name) => ({
        name: name.slice(0, -".tla.ts".length),
        filePath: NodePath.join(TS_MODELS_DIR, name),
      }));

    expect(models.length).toBeGreaterThanOrEqual(25);
    expect(verifySourceCitations(models, ROOT)).toEqual([]);
  });
});

it("rejects successful checker runs without a transition beyond the initial states", () => {
  const success = "Model checking completed. No error has been found.";
  const output = (states: number, depth: number) =>
    [
      success,
      `4 states generated, ${states} distinct states found, 0 states left on queue.`,
      `The depth of the complete state graph search is ${depth}.`,
    ].join("\n");
  expect(checkerVerdict(0, success).passed).toBe(false);
  expect(checkerVerdict(0, output(1, 1)).passed).toBe(false);
  expect(checkerVerdict(0, output(4, 1)).passed).toBe(false);
  expect(checkerVerdict(0, output(2, 2)).passed).toBe(true);
});
