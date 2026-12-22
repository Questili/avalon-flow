// oxlint-disable effecttsgo/node-builtin-import -- tests the zero-dependency Node CLI runner.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { extractSourceCitations, verifySourceCitations } from "./avalon-tla-ts.ts";

const ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const TS_MODELS_DIR = NodePath.join(ROOT, "verification", "avalon", "ts");

describe("avalon-tla-ts source citation drift guard", () => {
  it("extracts cited source paths and filenames from comments while ignoring URLs and .tla.ts self-refs", () => {
    const sample = [
      "// Sources: apps/server/src/avalon/spaces/AvalonSpaces.ts, components/AvalonApprovalDock.tsx, useAvalonChatDocks.ts",
      "// Checked with `npx --package tla-ts@0.0.21 tla sample.tla.ts` (see https://example.com/foo.ts).",
      "const ignored = 'NonExistent.ts';",
    ].join("\n");

    expect(extractSourceCitations(sample)).toEqual([
      "apps/server/src/avalon/spaces/AvalonSpaces.ts",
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
          "// Sources: apps/server/src/avalon/spaces/AvalonSpaces.ts, apps/web/src/avalon/DoesNotExist.tsx",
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

  it("verifies every committed verification/avalon/ts/*.tla.ts model has zero stale source citations", () => {
    const models = NodeFS.readdirSync(TS_MODELS_DIR)
      .filter((name) => name.endsWith(".tla.ts"))
      .toSorted()
      .map((name) => ({
        name: name.slice(0, -".tla.ts".length),
        filePath: NodePath.join(TS_MODELS_DIR, name),
      }));

    expect(models.length).toBeGreaterThanOrEqual(28);
    expect(verifySourceCitations(models, ROOT)).toEqual([]);
  });
});
