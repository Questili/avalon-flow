const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

const { decideCI, readWorkspace } = require("./ci-changes.cjs");

const packages = readWorkspace();
const pr = {
  name: "pull_request",
  pullRequest: { head: { ref: "fix/example" }, title: "fix: example", labels: [] },
};
const core = ["changes", "lint", "check"];
const build = [...core, "build", "test"];
const fullLinux = [...build, "test_mobile", "test_web", "test_server", "rust"];
const full = [...fullLinux, "release_smoke"];
const fullWithNative = [...fullLinux, "mobile_native_static_analysis", "release_smoke"];

for (const [name, files, event, tier, jobs] of [
  ["docs only", ["docs/user/install.md"], pr, "fast", core],
  [
    "one web component",
    ["apps/web/src/components/chat/ChatView.tsx"],
    pr,
    "fast",
    [...build, "test_web"],
  ],
  [
    "one Kin server file",
    ["apps/server/src/kin/pulse/weekMeasure.ts"],
    pr,
    "fast",
    [...build, "test_server"],
  ],
  [
    "one contracts file",
    ["packages/contracts/src/orchestration.ts"],
    pr,
    "fast",
    [...build, "test_mobile", "test_web", "test_server"],
  ],
  [
    "Kin migration",
    ["apps/server/src/kin/persistence/migrations/K001_ChatCore.ts"],
    pr,
    "full",
    full,
  ],
  ["T3 migration registry", ["apps/server/src/persistence/Migrations.ts"], pr, "full", full],
  ["relay migration", ["infra/relay/migrations/postgres/example/migration.sql"], pr, "full", full],
  ["lock file", ["pnpm-lock.yaml"], pr, "full", full],
  ["root manifest", ["package.json"], pr, "full", full],
  ["leaf server manifest", ["apps/server/package.json"], pr, "fast", [...build, "test_server"]],
  ["leaf web manifest", ["apps/web/package.json"], pr, "fast", [...build, "test_web"]],
  ["dependency patch", ["patches/example.patch"], pr, "full", full],
  ["CI workflow file", [".github/workflows/ci.yml"], pr, "full", full],
  ["unrelated workflow file", [".github/workflows/pr-size.yml"], pr, "fast", [...core, "test"]],
  ["unrelated GitHub script", [".github/scripts/pr-limits.cjs"], pr, "fast", [...core, "test"]],
  [
    "unrelated composite action",
    [".github/actions/drop-checkout-credentials/action.yml"],
    pr,
    "fast",
    core,
  ],
  ["core setup action", [".github/actions/setup-ci-deps/action.yml"], pr, "full", full],
  ["change detector action", [".github/actions/ci-changes/action.yml"], pr, "full", fullWithNative],
  ["change detector", [".github/scripts/ci-changes.cjs"], pr, "full", fullWithNative],
  [
    "mobile native lint action",
    [".github/actions/mobile-native-static-analysis/action.yml"],
    pr,
    "fast",
    [...core, "mobile_native_static_analysis"],
  ],
  [
    "mobile Brewfile",
    ["apps/mobile/Brewfile"],
    pr,
    "fast",
    [...build, "test_mobile", "mobile_native_static_analysis"],
  ],
  [
    "mobile Gradle manifest",
    ["apps/mobile/modules/t3-highlights/android/build.gradle"],
    pr,
    "fast",
    [...build, "test_mobile"],
  ],
  ["Rust manifest", ["native/resource-monitor/Cargo.toml"], pr, "fast", [...build, "rust"]],
  [
    "train branch",
    ["docs/user/install.md"],
    { ...pr, pullRequest: { ...pr.pullRequest, head: { ref: "train/next" } } },
    "full",
    full,
  ],
  [
    "upstream merge title",
    [],
    { ...pr, pullRequest: { ...pr.pullRequest, title: "chore(upstream): merge upstream" } },
    "full",
    full,
  ],
  [
    "labeled pull request",
    ["docs/user/install.md"],
    { ...pr, pullRequest: { ...pr.pullRequest, labels: [{ name: "full-ci" }] } },
    "full",
    full,
  ],
  [
    "push to main",
    ["docs/user/install.md"],
    { name: "push", ref: "refs/heads/main" },
    "full",
    full,
  ],
  ["manual dispatch", null, { name: "workflow_dispatch" }, "full", fullWithNative],
  [
    "mobile native file",
    ["apps/mobile/modules/t3-composer-editor/ios/T3ComposerEditorModule.swift"],
    pr,
    "fast",
    [...build, "test_mobile", "mobile_native_static_analysis"],
  ],
  [
    "mobile native analysis script",
    ["scripts/mobile-native-static-check.ts"],
    pr,
    "fast",
    [...build, "mobile_native_static_analysis"],
  ],
  ["Rust file", ["native/hyprland-snap-shot/src/main.rs"], pr, "fast", [...build, "rust"]],
  ["release smoke input", ["scripts/release-smoke.ts"], pr, "fast", [...build, "release_smoke"]],
  [
    "release smoke's transitive manifest parser",
    ["scripts/lib/update-manifest.ts"],
    pr,
    "fast",
    [...build, "test_mobile", "test_web", "test_server", "release_smoke"],
  ],
  [
    "unmapped source",
    ["unmapped.config"],
    pr,
    "fast",
    [...build, "test_mobile", "test_web", "test_server"],
  ],
  ["missing diff", null, pr, "full", fullWithNative],
  ["quoted git path", ['"a\\npath"'], pr, "full", fullWithNative],
  ["missing PR event", [], { name: "pull_request" }, "full", full],
]) {
  test(name, () => {
    const { outputs, summary } = decideCI(files, packages, event);
    assert.equal(outputs.tier, tier);
    const jobGates = {
      changes: true,
      lint: true,
      check: true,
      build: outputs.build || outputs.typecheck || outputs.desktop_launch,
      test: outputs.test,
      test_mobile: outputs.test_mobile,
      test_web: outputs.test_web,
      test_server: outputs.test_server,
      rust: outputs.rust,
      mobile_native_static_analysis: outputs.mobile_native,
      release_smoke: outputs.release_smoke,
    };
    assert.deepEqual(
      Object.keys(jobGates).filter((job) => jobGates[job]),
      jobs,
    );
    assert.match(summary, tier === "fast" ? /^Fast tier: / : /^Full tier: /);
    if (tier === "full") {
      assert.equal(outputs.test_packages, "");
      assert.equal(outputs.desktop_launch, true);
    } else {
      assert.match(summary, /skipped because/);
    }
  });
}

test("the labeled event promotes the same revision and writes the full-tier summary", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-changes-"));
  try {
    const pathsFile = join(dir, "paths");
    const eventFile = join(dir, "event.json");
    const summaryFile = join(dir, "summary.md");
    writeFileSync(pathsFile, "docs/user/install.md\n");
    const run = (action, label) => {
      writeFileSync(
        eventFile,
        JSON.stringify({ action, label: { name: label }, pull_request: pr.pullRequest }),
      );
      return execFileSync(
        process.execPath,
        [join(__dirname, "ci-changes.cjs"), "--paths", pathsFile],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            GITHUB_ACTIONS: "true",
            GITHUB_EVENT_NAME: "pull_request",
            GITHUB_EVENT_PATH: eventFile,
            GITHUB_STEP_SUMMARY: summaryFile,
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    };
    assert.match(run("labeled", "documentation"), /^tier=fast$/m);
    const output = run("labeled", "full-ci");
    assert.match(output, /^tier=full$/m);
    assert.match(output, /^mobile_native=false$/m);
    assert.match(
      readFileSync(summaryFile, "utf8"),
      /^Full tier: the pull request has the full-ci label\./m,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GitHub script and unrelated workflow edits run script tests without workspace suites", () => {
  for (const file of [".github/scripts/pr-limits.cjs", ".github/workflows/pr-size.yml"]) {
    const { affected, outputs } = decideCI([file], packages, pr);
    assert.deepEqual(affected, []);
    assert.equal(outputs.tier, "fast");
    assert.equal(outputs.github_scripts, true);
    assert.equal(outputs.test, true);
    assert.equal(outputs.test_packages, "none");
  }
});

test("Rust Cargo.toml routes only to rust and @t3tools/scripts", () => {
  const { affected, outputs } = decideCI(["native/resource-monitor/Cargo.toml"], packages, pr);
  assert.deepEqual(affected, ["@t3tools/scripts"]);
  assert.equal(outputs.tier, "fast");
  assert.equal(outputs.rust, true);
  assert.equal(outputs.test_packages, "@t3tools/scripts");
  assert.equal(outputs.test_web, false);
  assert.equal(outputs.test_server, false);
  assert.equal(outputs.mobile_native, false);
});

function readPushPaths(workflowFile) {
  const content = readFileSync(join(__dirname, "../workflows", workflowFile), "utf8");
  const lines = content.split(/\r?\n/);
  let inOn = false;
  let inPush = false;
  let inPaths = false;
  const paths = [];
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\S/.test(line)) {
      inOn = line.startsWith("on:");
      inPush = false;
      inPaths = false;
      continue;
    }
    if (!inOn) continue;
    if (/^  \S/.test(line)) {
      inPush = line.startsWith("  push:");
      inPaths = false;
      continue;
    }
    if (!inPush) continue;
    if (/^    \S/.test(line)) {
      inPaths = line.startsWith("    paths:");
      continue;
    }
    if (inPaths) {
      const match = /^      -\s+(.+?)\s*$/.exec(line);
      if (match) paths.push(match[1].replace(/^['"]|['"]$/g, ""));
    }
  }
  return paths;
}

function transitiveWorkspaceDirs(rootPackageName) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const seen = new Set();
  const queue = [rootPackageName];
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const pkg = byName.get(name);
    assert.ok(pkg, `Expected workspace package ${name} to exist`);
    for (const dep of pkg.deps) queue.push(dep);
  }
  return [...seen].map((name) => byName.get(name).dir).sort();
}

test("CD workflow on.push.paths stay in sync with transitive workspace dependencies", () => {
  for (const [workflowFile, packageName] of [
    ["deploy-relay.yml", "t3code-relay"],
    ["mobile-eas-production.yml", "@t3tools/mobile"],
    ["mobile-nitro-cd.yml", "@t3tools/mobile-nitro"],
  ]) {
    const paths = readPushPaths(workflowFile);
    assert.ok(paths.length > 0, `${workflowFile} must define on.push.paths`);
    assert.ok(!paths.includes("packages/**"), `${workflowFile} must not use broad packages/**`);
    assert.ok(!paths.includes("scripts/**"), `${workflowFile} must not use broad scripts/**`);

    for (const required of [
      "patches/**",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      `.github/workflows/${workflowFile}`,
    ]) {
      assert.ok(paths.includes(required), `${workflowFile} is missing ${required}`);
    }

    const expectedDirs = transitiveWorkspaceDirs(packageName);
    const coveredBy = (dir) =>
      paths.some(
        (pattern) =>
          pattern === `${dir}/**` ||
          (pattern.endsWith("/**") && dir.startsWith(pattern.slice(0, -2))),
      );
    const missing = expectedDirs.filter((dir) => !coveredBy(dir));
    assert.deepEqual(missing, [], `${workflowFile} is missing workspace dependency paths`);

    const expectedPackageGlobs = expectedDirs
      .filter((dir) => dir.startsWith("packages/"))
      .map((dir) => `${dir}/**`)
      .sort();
    const actualPackageGlobs = paths.filter((pattern) => pattern.startsWith("packages/")).sort();
    assert.deepEqual(
      actualPackageGlobs,
      expectedPackageGlobs,
      `${workflowFile} packages/* paths do not match readWorkspace() dependencies for ${packageName}`,
    );
  }
});
