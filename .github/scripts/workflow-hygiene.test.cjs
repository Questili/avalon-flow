const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const WORKFLOWS_DIR = join(__dirname, "..", "workflows");
const readWorkflow = (file) => readFileSync(join(WORKFLOWS_DIR, file), "utf8");
const workflowFiles = () =>
  readdirSync(WORKFLOWS_DIR)
    .filter((file) => file.endsWith(".yml"))
    .sort();

function parseJobs(text) {
  const body = text.split(/^jobs:\n/m)[1];
  if (!body) return {};
  const found = {};
  for (const block of body.split(/^(?=  [\w-]+:\n)/m)) {
    const name = /^  ([\w-]+):\n/.exec(block)?.[1];
    if (name) found[name] = block;
  }
  return found;
}

function isWorkflowCallOnly(text) {
  const onSection = /^on:\n((?:  .*\n|\n)*)/m.exec(text)?.[1];
  if (!onSection) return false;
  const triggers = Array.from(onSection.matchAll(/^  ([\w-]+):/gm), (match) => match[1]);
  return triggers.length === 1 && triggers[0] === "workflow_call";
}

function highVcpuBlacksmithRunners(jobBlock) {
  const header = jobBlock.split(/^ {4}steps:\n/m)[0];
  const matches = [];
  for (const line of header.split("\n")) {
    const stripped = line.replace(/#.*$/, "");
    for (const match of stripped.matchAll(/\bblacksmith-(\d+)vcpu-[\w.-]+/g)) {
      const vcpu = Number(match[1]);
      if (vcpu >= 12) matches.push(match[0]);
    }
  }
  return matches;
}

test("every step-based job across .github/workflows/*.yml declares timeout-minutes", () => {
  const missing = [];
  for (const file of workflowFiles()) {
    const text = readWorkflow(file);
    for (const [name, block] of Object.entries(parseJobs(text))) {
      if (/^ {4}uses: /m.test(block)) continue;
      if (!/^ {4}steps:\n/m.test(block)) continue;
      if (!/^ {4}timeout-minutes:/m.test(block)) {
        missing.push(`${file}:${name}`);
      }
    }
  }
  assert.deepEqual(
    missing,
    [],
    `Step-based jobs missing timeout-minutes:\n${missing.map((entry) => `  - ${entry}`).join("\n")}`,
  );
});

test("every job targeting a blacksmith runner with 12 or more vCPUs declares a concurrency group", () => {
  const callersByTarget = new Map();
  for (const file of workflowFiles()) {
    const text = readWorkflow(file);
    const hasTopLevelConcurrency = /^concurrency:\n/m.test(text);
    for (const [name, block] of Object.entries(parseJobs(text))) {
      const match = /^ {4}uses: \.\/\.github\/workflows\/([\w.-]+)\s*$/m.exec(block);
      if (!match) continue;
      const target = match[1];
      const hasConcurrency = hasTopLevelConcurrency || /^ {4}concurrency:\n/m.test(block);
      if (!callersByTarget.has(target)) callersByTarget.set(target, []);
      callersByTarget.get(target).push({ caller: `${file}:${name}`, hasConcurrency });
    }
  }

  const unguarded = [];
  for (const file of workflowFiles()) {
    const text = readWorkflow(file);
    const hasTopLevelConcurrency = /^concurrency:\n/m.test(text);
    const callOnly = isWorkflowCallOnly(text);
    for (const [name, block] of Object.entries(parseJobs(text))) {
      const runners = highVcpuBlacksmithRunners(block);
      if (runners.length === 0) continue;
      if (hasTopLevelConcurrency || /^ {4}concurrency:\n/m.test(block)) continue;
      if (callOnly) {
        const callers = callersByTarget.get(file) ?? [];
        if (callers.length > 0 && callers.every((entry) => entry.hasConcurrency)) continue;
      }
      unguarded.push(`${file}:${name} (${runners.join(", ")})`);
    }
  }
  assert.deepEqual(
    unguarded,
    [],
    `High-vCPU (>=12) blacksmith jobs missing concurrency:\n${unguarded.map((entry) => `  - ${entry}`).join("\n")}`,
  );
});

test("mobile-eas-production keeps cancel-in-progress: false with an explicit timeout", () => {
  const { production } = parseJobs(readWorkflow("mobile-eas-production.yml"));
  assert.match(production, /^ {4}timeout-minutes: 30$/m);
  assert.match(
    production,
    /^ {4}concurrency:\n {6}group: mobile-eas-production\n {6}cancel-in-progress: false$/m,
  );
});

test("pr-size runs a single label job and excludes .repos/ during checkout", () => {
  const jobs = parseJobs(readWorkflow("pr-size.yml"));
  assert.deepEqual(Object.keys(jobs), ["label"]);
  assert.match(jobs.label, /^ {4}timeout-minutes: 10$/m);
  assert.match(jobs.label, /sparse-checkout: \|\n {12}\/\*\n {12}!\/\.repos\/\n/);
  assert.match(jobs.label, /sparse-checkout-cone-mode: false/);
});

test("pr-vouch omits synchronize and runs a single non-matrix label job", () => {
  const text = readWorkflow("pr-vouch.yml");
  const prTargetTypes = /pull_request_target:\n {4}types: \[([^\]]+)\]/m.exec(text)?.[1] ?? "";
  assert.ok(prTargetTypes.length > 0, "pull_request_target types found");
  assert.doesNotMatch(prTargetTypes, /\bsynchronize\b/);

  const jobs = parseJobs(text);
  assert.deepEqual(Object.keys(jobs), ["label"]);
  assert.match(jobs.label, /^ {4}timeout-minutes: 10$/m);
  assert.doesNotMatch(jobs.label, /^ {4}strategy:\n/m);
  assert.doesNotMatch(jobs.label, /^ {6}matrix:\n/m);
});

test("pr-vouch evaluates VOUCHED.td, bots, and collaborator permissions in one runner", async () => {
  const { label } = parseJobs(readWorkflow("pr-vouch.yml"));
  const scriptSource = label.split(/^ {10}script: \|\n/m)[1].replace(/^ {12}/gm, "");
  const runVouch = new (Object.getPrototypeOf(async () => {}).constructor)(
    "github",
    "context",
    "core",
    scriptSource,
  );

  const vouchedContent = Buffer.from(
    ["# comment", "github:TrustedUser", "-github:BlockedUser spam"].join("\n"),
    "utf8",
  ).toString("base64");

  const permissionCalls = [];
  const added = [];
  const removed = [];

  const github = {
    rest: {
      repos: {
        async getContent({ path }) {
          assert.equal(path, ".github/VOUCHED.td");
          return { data: { content: vouchedContent } };
        },
        async getCollaboratorPermissionLevel({ username }) {
          permissionCalls.push(username);
          return { data: { permission: username === "maintainer" ? "write" : "read" } };
        },
      },
      issues: {
        async getLabel({ name }) {
          const defs = {
            "vouch:trusted": {
              color: "1f883d",
              description: "Author is trusted by repo permissions or the VOUCHED list.",
            },
            "vouch:unvouched": {
              color: "fbca04",
              description: "Author is not yet trusted in the VOUCHED list.",
            },
            "vouch:denounced": {
              color: "d1242f",
              description: "Author is explicitly blocked by the VOUCHED list.",
            },
          };
          return { data: defs[name] };
        },
        async updateLabel() {
          throw new Error("unexpected updateLabel");
        },
        async createLabel() {
          throw new Error("unexpected createLabel");
        },
        async removeLabel({ issue_number, name }) {
          removed.push([issue_number, name]);
        },
        async addLabels({ issue_number, labels }) {
          added.push([issue_number, labels]);
        },
      },
      pulls: {
        list: "pulls.list",
      },
    },
    async paginate(route) {
      assert.equal(route, "pulls.list");
      return [
        {
          number: 1,
          user: { login: "trusteduser", type: "User" },
          labels: [{ name: "vouch:unvouched" }],
        },
        { number: 2, user: { login: "blockeduser", type: "User" }, labels: [] },
        { number: 3, user: { login: "dependabot[bot]", type: "Bot" }, labels: [] },
        { number: 4, user: { login: "maintainer", type: "User" }, labels: [] },
        {
          number: 5,
          user: { login: "maintainer", type: "User" },
          labels: [{ name: "vouch:trusted" }],
        },
        { number: 6, user: { login: "newcomer", type: "User" }, labels: [] },
      ];
    },
  };

  await runVouch(
    github,
    {
      eventName: "push",
      repo: { owner: "example", repo: "app" },
      payload: { repository: { default_branch: "main" } },
    },
    { info() {} },
  );

  assert.deepEqual(permissionCalls, ["maintainer", "newcomer"]);
  assert.deepEqual(removed, [[1, "vouch:unvouched"]]);
  assert.deepEqual(added, [
    [1, ["vouch:trusted"]],
    [2, ["vouch:denounced"]],
    [3, ["vouch:trusted"]],
    [4, ["vouch:trusted"]],
    [6, ["vouch:unvouched"]],
  ]);
});
