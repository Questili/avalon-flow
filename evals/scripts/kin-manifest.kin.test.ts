// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import {
  buildKinCommands,
  checkKinManifest,
  KIN_BASELINE_ALL_MODELS,
  readKinManifest,
} from "./kin-manifest.ts";

const withFixture = (
  setup: {
    readonly files: Record<string, string>;
    readonly manifest: unknown;
    readonly readme: string;
  },
  run: (paths: {
    readonly casesDir: string;
    readonly manifestPath: string;
    readonly readmePath: string;
  }) => void,
) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-manifest-test-"));
  try {
    const casesDir = NodePath.join(root, "cases");
    NodeFS.mkdirSync(casesDir, { recursive: true });
    for (const [name, content] of Object.entries(setup.files)) {
      NodeFS.writeFileSync(NodePath.join(casesDir, name), content);
    }
    const manifestPath = NodePath.join(root, "kin-cases.json");
    NodeFS.writeFileSync(manifestPath, JSON.stringify(setup.manifest));
    const readmePath = NodePath.join(root, "README.md");
    NodeFS.writeFileSync(readmePath, setup.readme);
    run({ casesDir, manifestPath, readmePath });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

describe("kin-manifest", () => {
  it("passes on the repository manifest, case files, and evals/README.md", () => {
    const result = checkKinManifest();
    assert.deepStrictEqual(result.problems, []);
    assert.strictEqual(result.activeFiles.length, 26);
    assert.strictEqual(result.documentedFiles.length, 26);
    assert.strictEqual(result.totalCases, 958);
  });

  it("fails when a kin*.ndjson file is missing from the manifest or README", () => {
    withFixture(
      {
        files: {
          "kin.ndjson": '{"id":"a"}\n',
          "kin-extra.ndjson": '{"id":"b"}\n',
          "other.ndjson": '{"id":"ignored"}\n',
        },
        manifest: {
          cases: ["mcp-tool-use/cases/kin.ndjson"],
          excluded: [],
        },
        readme: "## Avalon Flow baseline\n\nUses `cases/kin.ndjson`.\n",
      },
      (paths) => {
        const result = checkKinManifest(paths);
        assert.isTrue(
          result.problems.some(
            (problem) =>
              problem.includes("missing from evals/scripts/kin-cases.json") &&
              problem.includes("kin-extra.ndjson"),
          ),
        );
      },
    );

    withFixture(
      {
        files: {
          "kin.ndjson": '{"id":"a"}\n',
          "kin-undoc.ndjson": '{"id":"b"}\n',
        },
        manifest: {
          cases: ["mcp-tool-use/cases/kin.ndjson", "mcp-tool-use/cases/kin-undoc.ndjson"],
          excluded: [],
        },
        readme: "## Avalon Flow baseline\n\nUses `cases/kin.ndjson`.\n",
      },
      (paths) => {
        const result = checkKinManifest(paths);
        assert.isTrue(
          result.problems.some(
            (problem) =>
              problem.includes("missing from evals/README.md") &&
              problem.includes("cases/kin-undoc.ndjson"),
          ),
        );
      },
    );
  });

  it("allows explicit exclusions only when a non-empty reason is given", () => {
    withFixture(
      {
        files: {
          "kin.ndjson": '{"id":"a"}\n',
          "kin-wip.ndjson": '{"id":"b"}\n',
        },
        manifest: {
          cases: ["mcp-tool-use/cases/kin.ndjson"],
          excluded: [{ file: "mcp-tool-use/cases/kin-wip.ndjson", reason: "temporary WIP suite" }],
        },
        readme: "## Avalon Flow baseline\n\nUses `cases/kin.ndjson`.\n",
      },
      (paths) => {
        const result = checkKinManifest(paths);
        assert.deepStrictEqual(result.problems, []);
      },
    );

    withFixture(
      {
        files: {
          "kin.ndjson": '{"id":"a"}\n',
          "kin-wip.ndjson": '{"id":"b"}\n',
        },
        manifest: {
          cases: ["mcp-tool-use/cases/kin.ndjson"],
          excluded: [{ file: "mcp-tool-use/cases/kin-wip.ndjson", reason: "   " }],
        },
        readme: "## Avalon Flow baseline\n\nUses `cases/kin.ndjson`.\n",
      },
      (paths) => {
        const result = checkKinManifest(paths);
        assert.isTrue(result.problems.some((problem) => problem.includes("non-empty reason")));
      },
    );
  });

  it("catches malformed NDJSON and duplicate case ids", () => {
    withFixture(
      {
        files: {
          "kin.ndjson": '{"id":"dup"}\n{not json\n',
          "kin-two.ndjson": '{"id":"dup"}\n',
        },
        manifest: {
          cases: ["mcp-tool-use/cases/kin.ndjson", "mcp-tool-use/cases/kin-two.ndjson"],
          excluded: [],
        },
        readme: "## Avalon Flow baseline\n\n`cases/kin.ndjson` and `cases/kin-two.ndjson`.\n",
      },
      (paths) => {
        const result = checkKinManifest(paths);
        assert.isTrue(result.problems.some((problem) => problem.includes("Invalid JSON")));
        assert.isTrue(
          result.problems.some((problem) => problem.includes('Duplicate case id "dup"')),
        );
      },
    );
  });

  it("builds all Kin gate commands from the single authoritative manifest", () => {
    const { cases } = readKinManifest();
    const expectedCases = [...cases];
    const casesIn = (args: ReadonlyArray<string>) =>
      args.flatMap((arg, index) => (arg === "--cases" ? [args[index + 1]] : []));

    const dry = buildKinCommands("dry", cases, []);
    assert.strictEqual(dry.length, 2);
    assert.deepStrictEqual(casesIn(dry[0]!.args), expectedCases);
    assert.includeMembers([...dry[0]!.args], ["--estimate", "--kin-layout", "legacy"]);
    assert.deepStrictEqual(casesIn(dry[1]!.args), expectedCases);
    assert.includeMembers([...dry[1]!.args], ["--estimate", "--kin-layout", "session"]);

    const baseline = buildKinCommands("baseline", cases, ["--model", "claude-haiku-5-5"]);
    assert.strictEqual(baseline.length, 1);
    assert.deepStrictEqual(casesIn(baseline[0]!.args), expectedCases);
    assert.includeMembers([...baseline[0]!.args], ["--samples", "8", "--top-up", "8"]);

    const candidate = buildKinCommands("candidate", cases, ["--baseline", "runs/base"]);
    assert.strictEqual(candidate.length, 1);
    assert.deepStrictEqual(casesIn(candidate[0]!.args), expectedCases);
    assert.includeMembers([...candidate[0]!.args], ["--samples", "3", "--top-up", "8"]);

    const surface = buildKinCommands("surface", cases, ["--run", "runs/base"]);
    assert.strictEqual(surface.length, 1);
    assert.deepStrictEqual(casesIn(surface[0]!.args), expectedCases);

    const changed = buildKinCommands("changed", cases, ["--plan"]);
    assert.strictEqual(changed.length, 1);
    assert.deepStrictEqual(casesIn(changed[0]!.args), expectedCases);

    const baselineAll = buildKinCommands("baseline:all", cases, []);
    assert.strictEqual(baselineAll.length, KIN_BASELINE_ALL_MODELS.length);
    for (const command of baselineAll) {
      assert.deepStrictEqual(casesIn(command.args), expectedCases);
    }
  });
});
