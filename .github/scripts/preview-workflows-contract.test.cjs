const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

const read = (path) => readFileSync(join(__dirname, "..", path), "utf8");

function workflowHeader(path) {
  return read(path).split(/^jobs:\n/m)[0];
}

function jobs(path) {
  const body = read(path).split(/^jobs:\n/m)[1];
  const found = {};
  for (const block of body.split(/^(?=  [\w-]+:\n)/m)) {
    const name = /^  ([\w-]+):\n/.exec(block)?.[1];
    if (name) found[name] = block;
  }
  return found;
}

const steps = (block) => block.split(/^ {4,6}- /m).slice(1);

test("relay-preview.yml uses job-level concurrency on deploy_preview and filters labeled events to relay:preview", () => {
  assert.doesNotMatch(
    workflowHeader("workflows/relay-preview.yml"),
    /^concurrency:/m,
    "relay-preview.yml must not declare workflow-level concurrency",
  );

  const { deploy_preview: deploy } = jobs("workflows/relay-preview.yml");
  assert.match(
    deploy,
    /^ {4}concurrency:\n {6}group: relay-preview-\$\{\{ github\.event\.pull_request\.number \}\}\n {6}cancel-in-progress: false$/m,
  );
  assert.match(
    deploy,
    /\(github\.event\.action != 'labeled' \|\| github\.event\.label\.name == 'relay:preview'\)/,
  );
  assert.match(deploy, /!startsWith\(github\.head_ref, 'kin\/worker\/'\)/);

  const { cleanup_pr: cleanup } = jobs("workflows/relay-preview-cleanup.yml");
  assert.match(
    cleanup,
    /^ {4}concurrency:\n {6}group: relay-preview-\$\{\{ github\.event\.pull_request\.number \}\}\n {6}cancel-in-progress: false$/m,
  );
});

test("desktop-macos-preview-publish.yml serializes publish and cleanup on a shared state group separate from build", () => {
  const { build, publish, cleanup } = jobs("workflows/desktop-macos-preview-publish.yml");

  assert.match(
    build,
    /^ {4}concurrency:\n {6}group: desktop-macos-preview-\$\{\{ needs\.resolve\.outputs\.pr_number \}\}-build\n {6}cancel-in-progress: true$/m,
  );
  assert.match(
    publish,
    /^ {4}concurrency:\n {6}group: desktop-macos-preview-\$\{\{ needs\.resolve\.outputs\.pr_number \}\}-state\n {6}cancel-in-progress: false$/m,
  );
  assert.match(
    cleanup,
    /^ {4}concurrency:\n {6}group: desktop-macos-preview-\$\{\{ github\.event\.pull_request\.number \}\}-state\n {6}cancel-in-progress: false$/m,
  );
});

test("desktop-macos-preview.yml stages vite-manifest.release.json immediately before Upload JS bundle", () => {
  const { build } = jobs("workflows/desktop-macos-preview.yml");
  const buildSteps = steps(build);
  const stageIndex = buildSteps.findIndex((step) =>
    step.startsWith("name: Stage web asset manifest\n"),
  );
  const uploadIndex = buildSteps.findIndex((step) => step.startsWith("name: Upload JS bundle\n"));

  assert.notEqual(stageIndex, -1, "Missing Stage web asset manifest step");
  assert.equal(
    uploadIndex,
    stageIndex + 1,
    "Stage web asset manifest must immediately precede Upload JS bundle",
  );
  assert.match(
    buildSteps[stageIndex],
    /manifest=apps\/server\/dist\/client\/\.vite\/manifest\.json/,
  );
  assert.match(
    buildSteps[stageIndex],
    /cp "\$manifest" apps\/server\/dist\/client\/vite-manifest\.release\.json/,
  );
});

test("stage-preview-bundle.py accepts server/dist/client/vite-manifest.release.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "t3-manifest-stage-"));
  try {
    const script = `
import sys, zipfile
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(__dirname)})
import importlib.util
spec = importlib.util.spec_from_file_location("stage_preview_bundle", Path(${JSON.stringify(join(__dirname, "stage-preview-bundle.py"))}))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
archive = Path(${JSON.stringify(join(dir, "bundle.zip"))})
dest = Path(${JSON.stringify(join(dir, "staged"))})
with zipfile.ZipFile(archive, "w") as zf:
    zf.writestr("server/dist/bin.mjs", b"bin")
    zf.writestr("server/dist/client/index.html", b"html")
    zf.writestr("server/dist/client/vite-manifest.release.json", b'{"index.html":{}}')
    zf.writestr("desktop/dist-electron/main.cjs", b"main")
mod.stage_bundle(archive, dest)
assert (dest / "server/dist/client/vite-manifest.release.json").read_bytes() == b'{"index.html":{}}'
`;
    const result = spawnSync("python3", ["-B", "-c", script], { encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mobile-eas-preview.yml guards both ios and android jobs against kin/worker/ branches", () => {
  const { ios, android } = jobs("workflows/mobile-eas-preview.yml");
  for (const [name, block] of [
    ["ios", ios],
    ["android", android],
  ]) {
    const ifBlock = block.split(/^ {4}runs-on:/m)[0];
    assert.match(
      ifBlock,
      /!startsWith\(github\.head_ref, 'kin\/worker\/'\)/,
      `${name} job must skip kin/worker/ branches`,
    );
  }
});

test("web-preview.yml uses job-level concurrency, structured JSON parsing, and paginated bot-filtered PR comments", async () => {
  assert.doesNotMatch(
    workflowHeader("workflows/web-preview.yml"),
    /^concurrency:/m,
    "web-preview.yml must not declare workflow-level concurrency",
  );

  const { deploy } = jobs("workflows/web-preview.yml");
  assert.match(
    deploy,
    /^ {4}concurrency:\n {6}group: web-preview-\$\{\{ github\.event\.pull_request\.number \}\}\n {6}cancel-in-progress: true$/m,
  );

  const deploySteps = steps(deploy);
  const deployStep = deploySteps.find((step) => /name: Deploy preview\n/.test(step));
  assert.ok(deployStep, "Missing Deploy preview step");
  assert.match(deployStep, /--format=json/);
  assert.doesNotMatch(deployStep, /\bgrep\b/);

  const commentStep = deploySteps.find((step) => step.startsWith("name: Comment deployment URL\n"));
  assert.ok(commentStep, "Missing Comment deployment URL step");
  assert.match(commentStep, /github\.paginate\(github\.rest\.issues\.listComments,/);
  assert.match(commentStep, /comment\.user\?\.login === "github-actions\[bot\]"/);

  // Execute the inline github-script with >100 comments and a non-bot spoofed marker comment.
  const commentScriptSource = commentStep.split(/^ {10}script: \|\n/m)[1].replace(/^ {12}/gm, "");
  const runComment = new (Object.getPrototypeOf(async () => {}).constructor)(
    "github",
    "context",
    commentScriptSource,
  );

  const updated = [];
  const created = [];
  const listCommentsRef = () => {
    throw new Error("listComments must be called via github.paginate");
  };
  const comments = [
    { id: 1, user: { login: "someone-else" }, body: "<!-- web-preview-deploy --> spoofed" },
    ...Array.from({ length: 105 }, (_, i) => ({
      id: i + 2,
      user: { login: "reviewer" },
      body: `comment ${i}`,
    })),
    { id: 200, user: { login: "github-actions[bot]" }, body: "<!-- web-preview-deploy -->\nold" },
  ];

  const prevUrl = process.env.DEPLOYMENT_URL;
  const prevSha = process.env.HEAD_SHA;
  process.env.DEPLOYMENT_URL = "https://t3code-fixture-pinglabs.vercel.app";
  process.env.HEAD_SHA = "abcdef1234567890";
  try {
    await runComment(
      {
        async paginate(fn, params) {
          assert.equal(fn, listCommentsRef);
          assert.equal(params.issue_number, 42);
          assert.equal(params.per_page, 100);
          return comments;
        },
        rest: {
          issues: {
            listComments: listCommentsRef,
            async updateComment(params) {
              updated.push(params);
            },
            async createComment(params) {
              created.push(params);
            },
          },
        },
      },
      {
        repo: { owner: "Questili", repo: "avalon-flow" },
        payload: { pull_request: { number: 42 } },
      },
    );
  } finally {
    if (prevUrl === undefined) delete process.env.DEPLOYMENT_URL;
    else process.env.DEPLOYMENT_URL = prevUrl;
    if (prevSha === undefined) delete process.env.HEAD_SHA;
    else process.env.HEAD_SHA = prevSha;
  }

  assert.equal(created.length, 0);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].comment_id, 200);
  assert.match(updated[0].body, /https:\/\/t3code-fixture-pinglabs\.vercel\.app \(for abcdef1\)/);
});
