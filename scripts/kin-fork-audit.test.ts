import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  analyzeFootprintDiff,
  formatForkAuditSummary,
  isTranslationFile,
  kinForkAudit,
  parseDriftBaseline,
  parseNumstat,
  summarizeBrandRules,
  type FootprintManifest,
} from "./kin-fork-audit.ts";
import { parseBrandRules } from "./lib/kinBrandEngine.ts";

const SAMPLE_RULES = `text:
  - files: [apps/web/src/app.ts]
    from: "T3 Code"
    to: "Avalon Flow"
  - files: [apps/server/src/index.ts]
    from: "T3 Code"
    to: "Avalon Flow"
ignore:
  - reason: "keep upstream identifier"
    files: [apps/server/src/keep.ts]
leaks:
  allow:
    - reason: "shared policy key"
      leak: bundle-id
      files: [apps/desktop/src/policy.ts]
    - reason: "upstream fallback"
      leak: t3-domain
      files: [apps/web/src/link.ts]
remove:
  - reason: "drop upstream cache"
    files: [.task-cache.json]
sourceAssets:
  apps/web/src/logo.tsx: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
addAssets:
  - apps/web/public/favicon.ico
scopes:
  web:
    reason: "hosted web app"
    files: [apps/web/**]
    allowLeaks:
      - reason: "web scope exception"
        files: [apps/web/src/link.ts]
  host:
    reason: "self-hosted server"
    files: [apps/server/**]
`;

const SAMPLE_DRIFT = `# Header comment
# Second comment

apps/desktop/src/A.ts\t"T3 Code"
apps/desktop/src/A.ts\t"t3code"
apps/web/src/B.ts\t"T3 Code"
apps/server/src/C.ts\t"T3 Code"
apps/web/src/B.ts\t"t3code"
apps/web/src/B.ts\t"com.t3tools"
`;

describe("kin-fork-audit", () => {
  it("excludes translation files and kinOwned paths while sorting top hotspots deterministically", () => {
    assert.strictEqual(isTranslationFile("apps/web/src/i18n/translations/en.json"), true);
    assert.strictEqual(isTranslationFile("apps/desktop/src/i18n/translations/pt-BR.json"), true);
    assert.strictEqual(isTranslationFile("i18n/translations/de.json"), true);
    assert.strictEqual(isTranslationFile("apps/web/src/i18n/index.ts"), false);

    const footprint: FootprintManifest = {
      upstreamBase: "0123456789abcdef0123456789abcdef01234567",
      kinOwned: ["scripts/kin*", "apps/server/src/kin/**"],
      knownT3Files: [
        "apps/web/src/i18n/translations/en.json",
        "apps/server/src/alpha.ts",
        "apps/server/src/beta.ts",
        "apps/server/src/gamma.ts",
        "apps/server/src/binary.png",
        "scripts/kin-owned.ts",
      ],
    };

    const numstat = parseNumstat(
      [
        "400\t100\tapps/web/src/i18n/translations/en.json",
        "90\t10\tapps/server/src/beta.ts",
        "70\t30\tapps/server/src/alpha.ts",
        "200\t50\tapps/server/src/gamma.ts",
        "-\t-\tapps/server/src/binary.png",
        "500\t0\tscripts/kin-owned.ts",
        "999\t0\tuntracked-not-known.ts",
      ].join("\n"),
    );

    const summary = analyzeFootprintDiff(footprint, numstat, {
      top: 2,
      highChurnThreshold: 100,
    });

    assert.strictEqual(summary.totalChangedFiles, 5);
    assert.strictEqual(summary.totalDiffLines, 950);
    assert.strictEqual(summary.i18nChangedFiles, 1);
    assert.strictEqual(summary.i18nDiffLines, 500);
    assert.strictEqual(summary.nonI18nChangedFiles, 4);
    assert.strictEqual(summary.nonI18nDiffLines, 450);
    assert.strictEqual(summary.highChurnFileCount, 3);
    assert.deepStrictEqual(summary.topHotspots, [
      { file: "apps/server/src/gamma.ts", added: 200, deleted: 50, changed: 250 },
      { file: "apps/server/src/alpha.ts", added: 70, deleted: 30, changed: 100 },
    ]);
  });

  it.effect("parses branding/rules.yaml section counts via parseBrandRules", () =>
    Effect.gen(function* () {
      const rules = yield* parseBrandRules(SAMPLE_RULES);
      const summary = summarizeBrandRules(rules);

      assert.deepStrictEqual(summary, {
        textRuleCount: 2,
        ignoreCount: 1,
        leakAllowanceCount: 2,
        removeCount: 1,
        sourceAssetCount: 1,
        addAssetCount: 1,
        scopeCount: 2,
        scopeLeakAllowanceCounts: {
          host: 0,
          web: 1,
        },
      });
    }),
  );

  it("parses branding/drift-baseline.txt ignoring comments and blank lines", () => {
    const summary = parseDriftBaseline(SAMPLE_DRIFT, 2);

    assert.strictEqual(summary.entryCount, 6);
    assert.strictEqual(summary.uniqueFileCount, 3);
    assert.deepStrictEqual(summary.topFiles, [
      { file: "apps/web/src/B.ts", entries: 3 },
      { file: "apps/desktop/src/A.ts", entries: 2 },
    ]);
  });

  it.live("runs end-to-end against a temporary git checkout with deterministic output", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const repo = yield* fs.makeTempDirectoryScoped({ prefix: "kin-fork-audit-test-" });

      const git = (args: ReadonlyArray<string>) =>
        spawner.string(ChildProcess.make("git", args, { cwd: repo }));

      yield* git(["init", "-q"]);
      yield* git(["config", "user.email", "test@avalonflow.invalid"]);
      yield* git(["config", "user.name", "Audit Test"]);

      yield* fs.makeDirectory(path.join(repo, "apps/web/src/i18n/translations"), {
        recursive: true,
      });
      yield* fs.makeDirectory(path.join(repo, "apps/server/src"), { recursive: true });
      yield* fs.writeFileString(path.join(repo, "apps/server/src/upstream.ts"), "line1\n");
      yield* fs.writeFileString(
        path.join(repo, "apps/web/src/i18n/translations/en.json"),
        '{"a":"1"}\n',
      );
      yield* git(["add", "."]);
      yield* git(["commit", "-q", "-m", "upstream base"]);

      const upstreamBase = (yield* git(["rev-parse", "HEAD"])).trim();

      yield* fs.writeFileString(
        path.join(repo, "apps/server/src/upstream.ts"),
        Array.from({ length: 120 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n",
      );
      yield* fs.writeFileString(
        path.join(repo, "apps/web/src/i18n/translations/en.json"),
        Array.from({ length: 50 }, (_, i) => `"k${i}": "v${i}"`).join("\n") + "\n",
      );
      yield* fs.makeDirectory(path.join(repo, "scripts"), { recursive: true });
      yield* fs.makeDirectory(path.join(repo, "branding"), { recursive: true });
      yield* fs.writeFileString(
        path.join(repo, "scripts/kin-t3-footprint.json"),
        JSON.stringify(
          {
            upstreamBase,
            kinOwned: ["scripts/kin*", "branding/**"],
            knownT3Files: ["apps/server/src/upstream.ts", "apps/web/src/i18n/translations/en.json"],
          },
          null,
          2,
        ),
      );
      yield* fs.writeFileString(path.join(repo, "branding/rules.yaml"), SAMPLE_RULES);
      yield* fs.writeFileString(path.join(repo, "branding/drift-baseline.txt"), SAMPLE_DRIFT);
      yield* git(["add", "."]);
      yield* git(["commit", "-q", "-m", "fork changes"]);

      const first = yield* kinForkAudit({ repoRoot: repo, top: 5, highChurnThreshold: 100 });
      const second = yield* kinForkAudit({ repoRoot: repo, top: 5, highChurnThreshold: 100 });

      assert.strictEqual(JSON.stringify(first, null, 2), JSON.stringify(second, null, 2));
      assert.strictEqual(first.footprint.nonI18nDiffLines, 121);
      assert.strictEqual(first.footprint.nonI18nChangedFiles, 1);
      assert.strictEqual(first.footprint.highChurnFileCount, 1);
      assert.strictEqual(first.footprint.i18nChangedFiles, 1);
      assert.strictEqual(first.branding.rules.leakAllowanceCount, 2);
      assert.strictEqual(first.branding.driftBaseline.entryCount, 6);

      const text = formatForkAuditSummary(first);
      assert.include(text, "Non-i18n fork-diff lines: 121");
      assert.include(text, "High-churn upstream files (>=100 lines): 1");
      assert.include(text, "Branding drift-baseline entries: 6 (3 unique files)");
      assert.include(text, "Branding leak allowances: 2");
      assert.include(text, "apps/server/src/upstream.ts");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
