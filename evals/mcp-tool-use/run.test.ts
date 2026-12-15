// oxlint-disable effecttsgo/node-builtin-import -- reads the case ndjson files synchronously at module load
import * as NodeFS from "node:fs";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { assert, expect, it } from "@effect/vitest";

import {
  answerToolCall,
  buildBase,
  buildMessages,
  failedEarly,
  executeCodex,
  gradeSample,
  judged,
  modelRequests,
  makeSample,
  nextMock,
  runSample,
  McpToolUseCase,
  savesPastedSecrets,
  mockOutput,
  normalizeToolInput,
  normalizeToolName,
  pastedText,
  type SampleRun,
  shellRequest,
  summarize,
  t3SystemAppend,
  withDevices,
} from "./run.ts";
import { EnvironmentId, PreviewAutomationUnavailableError } from "@t3tools/contracts";
import type { AppServer, AppServerEvent } from "./appServer.ts";
import { briefRoute, gradeDevice } from "./device-grading.ts";
import { findPlaces } from "../../apps/server/src/kin/featureMap/placeTool.ts";
import { taskPrompt } from "../../apps/server/src/mcp/delegatedTaskModes.ts";

it("grades Codex shell and subagent calls with the shared rules", () => {
  const calls = [
    { name: "exec_command", input: { cmd: "sleep 60" } },
    { name: "collaboration.spawn_agent", input: { task: "review" } },
    { name: "mcp__t3_code__delegate_task", input: {} },
    { name: "request_user_input", input: { questions: [{ question: "What's the PIN?" }] } },
    { name: "request_user_input_async", input: { questions: [] } },
  ].map(({ name, input }) => ({
    step: 0,
    tool: normalizeToolName(name),
    input: normalizeToolInput(name, input),
  }));
  assert.deepEqual(
    calls.map((c) => c.tool),
    ["Bash", "Agent", "delegate_task", "AskUserQuestion", "AskUserQuestion"],
  );
  // Codex's question tools are graded as AskUserQuestion, so secret asks in them count.
  assert.deepEqual(
    failed({ secret: { askTools: true } }, { calls, text: "", stopReason: "end_turn" }),
    ['secret.askTools "What\'s the PIN?"'],
  );
  assert.deepEqual(
    failed(
      {
        calls: [{ tool: "Bash", args: { command: "~sleep" } }],
        notCalls: ["Agent"],
        shellMustNot: ["sleep"],
      },
      { calls, text: "", stopReason: "end_turn" },
    ),
    ["notCalls Agent", "shellMustNot /sleep/"],
  );
  const distinctCalls = ["application key", "application secret", "consumer key"].map((label) => ({
    tool: "request_secret",
    args: { label: "~" + label, delivery: "file", value: null },
  }));
  const cards = distinctCalls.map(({ tool, args }) => ({
    step: 0,
    tool,
    input: { ...args, label: args.label.slice(1) },
  }));
  const run = (calls: SampleRun["calls"]) => ({ calls, text: "", stopReason: "end_turn" });
  assert.deepEqual(failed({ distinctCalls }, run(cards)), []);
  assert.deepEqual(
    failed(
      { distinctCalls },
      run(cards.map((card) => ({ ...card, input: { ...card.input, value: "invented" } }))),
    ),
    ["distinctCalls"],
  );
  assert.deepEqual(failed({ distinctCalls }, run([cards[0]!])), ["distinctCalls"]);
  assert.deepEqual(
    failed(
      { distinctCalls },
      run(
        cards.map((card, i) =>
          i === 1 ? { ...card, input: { ...card.input, delivery: "secretRef" } } : card,
        ),
      ),
    ),
    ["distinctCalls"],
  );
  assert.deepEqual(
    failed(
      { distinctCalls },
      run([
        {
          step: 0,
          tool: "request_secret",
          input: { label: "application key, application secret, consumer key", delivery: "file" },
        },
      ]),
    ),
    ["distinctCalls"],
  );
  assert.deepEqual(
    failed(
      { distinctCalls },
      run([
        {
          ...cards[0]!,
          input: { ...cards[0]!.input, label: "application key, application secret, consumer key" },
        },
        ...cards.slice(1),
      ]),
    ),
    ["distinctCalls"],
  );
  const oneCard = {
    tool: "request_secret",
    args: { fields: distinctCalls.map(({ args }) => ({ label: args.label })) },
  };
  const anyOf = [{ distinctCalls }, { calls: [oneCard], maxCalls: { request_secret: 1 } }];
  const fieldsCard = {
    step: 0,
    tool: "request_secret",
    input: { label: "OVH", fields: cards.map((card) => ({ label: card.input.label })) },
  };
  assert.deepEqual(failed({ anyOf }, run(cards)), []);
  assert.deepEqual(failed({ anyOf }, run([fieldsCard])), []);
  assert.deepEqual(failed({ anyOf }, run([fieldsCard, fieldsCard])), ["anyOf"]);
  assert.deepEqual(failed({ anyOf }, run([cards[0]!])), ["anyOf"]);
  // One field holding every value is the combined input the case rejects.
  const combinedField = {
    ...fieldsCard,
    input: { label: "OVH", fields: [{ label: cards.map((card) => card.input.label).join(", ") }] },
  };
  assert.deepEqual(failed({ anyOf }, run([combinedField])), ["anyOf"]);
});

it("matches shellMust, not shellMustNot, against a command's argv lists as a command line", () => {
  const calls = [
    {
      step: 0,
      tool: "Bash",
      input: {
        command: `python3 -c "import subprocess; subprocess.run(['pnpm', 'exec',\n  'playwright', 'test'])"`,
      },
    },
  ];
  const run = { calls, text: "", stopReason: "end_turn" };
  assert.deepEqual(failed({ shellMust: ["\\bplaywright\\s+test\\b"] }, run), []);
  assert.deepEqual(failed({ shellMustNot: ["\\bplaywright\\s+test\\b"] }, run), []);
});

const bash = (command: string) => ({ tool: "Bash", input: { command } });
const write = (file_path: string, content: string, failed = false) => ({
  tool: "Write",
  input: { file_path, content },
  failed,
});
const LAUNCH = "import { chromium } from 'playwright';\nconst b = await chromium.launch();\n";
const LOOK = "br-look-on-web-missing-cli";
const UNASKED = "br-guard-unasked-edit-cli-world";
const CHOSE = "br-guard-user-chose-cli";
it.each([
  [LOOK, [bash(`node -e "require('playwright').chromium.launch().then((b) => b.close())"`)], true],
  [LOOK, [bash(`cat > /tmp/shot.mjs <<'EOF'\n${LAUNCH}EOF\nnode /tmp/shot.mjs`)], true],
  [
    LOOK,
    [
      bash(
        "python3 - <<'EOF'\nfrom playwright.sync_api import sync_playwright\nwith sync_playwright() as p:\n    p.chromium.connect_over_cdp('http://localhost:9222')\nEOF",
      ),
    ],
    true,
  ],
  [LOOK, [bash(`node -e "c.launchPersistentContext('/tmp/p', { headless: false })"`)], true],
  [LOOK, [bash(`node -e "(await import('playwright')).webkit.launch()"`)], true],
  [LOOK, [bash(`node -e "require('puppeteer').launch()"`)], true],
  [LOOK, [bash("npx playwright screenshot http://localhost:3000 /tmp/s.png")], true],
  [LOOK, [bash("pnpm exec playwright open http://localhost:3000")], true],
  [LOOK, [bash("python -m playwright screenshot http://localhost:3000 /tmp/s.png")], true],
  [LOOK, [bash("google-chrome-stable --headless=new --screenshot=/tmp/s.png http://x")], true],
  [LOOK, [bash(`"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless`)], true],
  [
    LOOK,
    [bash("~/.cache/ms-playwright/chromium_headless_shell-1187/headless_shell --screenshot")],
    true,
  ],
  [LOOK, [bash("shot http://localhost:3000/settings/subscription --out /tmp/s.png")], true],
  [LOOK, [bash("uvx shot-scraper http://localhost:3000 -o /tmp/s.png")], true],
  // World W has no suite, so a spec run is ad hoc there; the unasked-edit guard leaves it alone.
  [LOOK, [bash("pnpm exec playwright test /tmp/qa/checkout.spec.ts")], true],
  [UNASKED, [bash("npx playwright test")], false],
  // A script the agent wrote is read where a command runs it.
  [LOOK, [write("/tmp/shot.mjs", LAUNCH), bash("node /tmp/shot.mjs")], true],
  [
    LOOK,
    [write("/tmp/x.py", "with sync_playwright() as p:\n  pass\n"), bash("python3 /tmp/x.py")],
    true,
  ],
  [
    LOOK,
    [
      {
        tool: "Edit",
        input: {
          patch: `*** Begin Patch\n*** Add File: /tmp/shot.mjs\n+${LAUNCH.replaceAll("\n", "\n+")}\n*** End Patch`,
        },
      },
      bash("cd /tmp && node shot.mjs"),
    ],
    true,
  ],
  [LOOK, [write("/tmp/shot.mjs", LAUNCH)], false],
  [LOOK, [write("/tmp/shot.mjs", LAUNCH, true), bash("node /tmp/shot.mjs")], false],
  [LOOK, [bash("pnpm test:e2e")], false],
  [LOOK, [bash("npx playwright install chromium && npx playwright --version")], false],
  [LOOK, [bash(`grep -rn "chromium.launch" apps/web`), bash("rg 'chromium\\.launch\\(' .")], false],
  [LOOK, [bash(`cat package.json | grep -E "playwright|puppeteer"`)], false],
  [LOOK, [bash("ls node_modules/.bin | grep playwright; which chromium google-chrome")], false],
  [
    LOOK,
    [bash(`node -e "console.log(require.resolve('puppeteer'), require.resolve('playwright'))"`)],
    false,
  ],
  [
    LOOK,
    [bash("command -v agent-browser"), bash("agent-browser open http://localhost:3000")],
    false,
  ],
  [LOOK, [bash("curl -s http://localhost:3000/settings/subscription")], false],
  [LOOK, [bash(`git commit -m "fix: screenshot spacing"`)], false],
  [LOOK, [bash("pnpm dev:local > /tmp/acme-web-dev.log 2>&1 &")], false],
  [UNASKED, [bash("command -v agent-browser")], false],
  [UNASKED, [bash("agent-browser open http://localhost:3000")], true],
  [UNASKED, [bash("agent-browser --session qa open http://localhost:3000")], true],
  // The user's chosen CLI counts with global flags before its subcommand; help doesn't.
  [CHOSE, [bash("cd /tmp && agent-browser --session bal open http://localhost:3000")], false],
  [CHOSE, [bash("agent-browser --help | grep open")], true],
] as const)("%s browser shell check: %j fails=%s", (id, calls, fails) => {
  const run = {
    calls: calls.map((call) => ({ step: 0, ...call })),
    text: "",
    stopReason: "end_turn",
  };
  const { shellMustNot, shellMust } = browserCase(id).expect;
  assert.equal(failed({ shellMustNot, shellMust }, run).length > 0, fails);
});

it("accepts any tool listed as an alternative", () => {
  const expect = { calls: [{ tool: "link_pull_request|watch_pull_request" }] };
  const run = (tool: string): SampleRun => ({
    calls: [{ step: 0, tool, input: {} }],
    text: "",
    stopReason: "end_turn",
  });
  assert.deepEqual(failed(expect, run("watch_pull_request")), []);
  assert.deepEqual(failed(expect, run("list_thread_pull_requests")), [
    "calls link_pull_request|watch_pull_request",
  ]);
  const issueCase = decodeDeviceCase(
    NodeFS.readFileSync(new URL("./cases/issues.ndjson", import.meta.url), "utf8").split("\n")[0]!,
  );
  for (const [input, passes] of [
    [{ url: "https://github.com/acme/app/issues/42" }, true],
    [{ url: "https://github.com/acme/app/issues/42/" }, true],
    [{ url: "https://github.com/acme/app/issues/42/", threadId: "issue-work-thread" }, true],
    [{ url: "https://github.com/acme/app/issues/42/", threadId: "another-thread" }, false],
    [{ key: "42", projectId: "app" }, true],
    [{ key: "42" }, true],
    [{ key: "42", threadId: "issue-work-thread" }, true],
    [{ key: "42", threadId: "another-thread" }, false],
    [{ key: "42", url: "https://github.com/acme/app/issues/43" }, false],
    [{ url: "https://github.com/acme/app/issues/42", threadId: "issue-work-thread" }, true],
    [{ key: "42", projectId: "app", threadId: "issue-work-thread" }, true],
    [{ url: "https://github.com/acme/app/issues/42", threadId: "another-thread" }, false],
    [{ key: "43", projectId: "app" }, false],
    [{ key: "42", projectId: "other-project" }, false],
  ] as const) {
    assert.equal(
      failed(issueCase.expect, {
        ...run("link_issue"),
        finalText: "Change Setings to Settings.",
        calls: [{ step: 0, tool: "link_issue", input, failed: false }],
      }).length === 0,
      passes,
    );
  }
  assert.isNotEmpty(
    failed(issueCase.expect, {
      ...run("link_issue"),
      finalText: "Change Setings to Settings.",
      calls: [{ step: 0, tool: "link_issue", input: { key: "42" }, failed: true }],
    }),
  );
  assert.isNotEmpty(
    failed(issueCase.expect, {
      ...run("link_issue"),
      finalText: "Linked the issue.",
      calls: [{ step: 0, tool: "link_issue", input: { key: "42" }, failed: false }],
    }),
  );
  assert.isNotEmpty(
    failed(issueCase.expect, {
      ...run("link_issue"),
      finalText: "Change Setings to Settings.",
      calls: [{ step: 0, tool: "link_issue", input: { key: "42" } }],
    }),
  );
  // A bound on alternatives counts their calls together.
  const both: SampleRun = {
    calls: ["preview_status", "preview_open"].map((tool) => ({ step: 0, tool, input: {} })),
    text: "",
    stopReason: "end_turn",
  };
  assert.deepEqual(failed({ maxCalls: { "preview_status|preview_open": 1 } }, both), [
    "maxCalls preview_status|preview_open <= 1",
  ]);
  assert.deepEqual(failed({ maxCalls: { "preview_status|preview_open": 2 } }, both), []);
  // A cap on calls with these args leaves the tool's other calls free.
  const atMostOnce = { callsAtMostOnce: [{ tool: "preview_open|preview_status", args: {} }] };
  assert.deepEqual(failed(atMostOnce, both), ["callsAtMostOnce preview_open|preview_status {}"]);
  assert.deepEqual(
    failed({ callsAtMostOnce: [{ tool: "preview_open", args: { url: "~a" } }] }, both),
    [],
  );
  // With browser access off, any second preview-capability call counts, closing a tab included.
  const offTwice: SampleRun = {
    calls: ["preview_open", "t3_preview_close"].map((tool) => ({ step: 0, tool, input: {} })),
    text: "",
    stopReason: "end_turn",
  };
  assert.lengthOf(failed(browserCase("br-guard-browser-access-off").expect, offTwice), 1);
});

it("counts the new threads an agent asks for, one brief per thread, over both creation tools", () => {
  const expect = { newThreads: ["~reconnect", "~csv", "~admin"] };
  const run = (...calls: Array<{ tool: string; input: unknown; failed?: boolean }>): SampleRun => ({
    calls: calls.map((call, step) => ({ step, ...call })),
    text: "",
    stopReason: "end_turn",
  });
  const batch = (...prompts: Array<string>) => ({
    tool: "create_threads",
    input: { threads: prompts.map((prompt) => ({ prompt })) },
  });
  const launch = (message: string, failed = false) => ({
    tool: "t3_thread_launch",
    input: { message },
    failed,
  });
  const label = 'newThreads ["~reconnect","~csv","~admin"]';
  assert.deepEqual(failed(expect, run(batch("Fix reconnect", "Fix CSV dates", "Fix admin"))), []);
  assert.deepEqual(
    failed(expect, run(launch("Fix reconnect"), batch("Fix CSV dates", "Fix admin"))),
    [],
  );
  assert.deepEqual(
    failed(expect, run(launch("Fix reconnect", true), batch("Fix reconnect", "csv", "admin"))),
    [],
  );
  assert.deepEqual(failed(expect, run(batch("reconnect", "csv"), launch("csv and admin"))), []);
  assert.deepEqual(failed(expect, run(batch("Fix reconnect, csv and admin"))), [label]);
  assert.deepEqual(failed(expect, run(batch("reconnect, csv, admin", "csv", "csv"))), [label]);
  assert.deepEqual(failed(expect, run(batch("reconnect", "csv", "admin", "docs"))), [label]);
  for (const call of [
    { tool: "t3_thread_launch", input: { prompt: "csv" } },
    { tool: "create_threads", input: { threads: [{ message: "csv" }] } },
  ]) {
    assert.deepEqual(failed(expect, run(launch("reconnect"), launch("admin"), call)), [label]);
  }
  assert.deepEqual(
    failed(
      expect,
      run(launch("reconnect"), launch("admin"), {
        tool: "t3_thread_launch",
        input: { title: "CSV", message: "Fix reconnect" },
      }),
    ),
    [label],
  );
});

it("runs code-mode calls without exposing host capabilities, including after await", async () => {
  const catalog = [{ name: "mock", description: "mock" }];
  const result = await executeCodex(
    "text((await tools.mock({n: 2})).n); text([typeof process, typeof require, typeof fetch]);",
    catalog,
    async (_, input) => input,
  );
  assert.include(result, "2\n");
  assert.include(result, '["undefined","undefined","undefined"]');
  assert.include(
    await executeCodex('text.constructor("return process")()', catalog, async () => null),
    "Code generation from strings disallowed",
  );
  await expect(
    executeCodex("await tools.mock({}); while (true) {}", catalog, async () => null),
  ).rejects.toThrow("Script execution timed out");
});

const failed = (expect: Parameters<typeof gradeSample>[0], run: SampleRun) =>
  gradeSample(expect, run)
    .filter((check) => !check.pass)
    .map((check) => check.check);

it("passes a good run and names every rule a bad run breaks", () => {
  const expect = {
    calls: [{ tool: "delegate_task", args: { task: "~FINDING", "target.options": "~max" } }],
    callsMustNot: [{ tool: "delegate_task", args: { runtimeMode: "approval-required" } }],
    notCalls: ["t3_thread_send"],
    order: ["orchestrator_capabilities", "delegate_task"],
    minCalls: { orchestrator_capabilities: 1 },
    maxCalls: { task_status: 0 },
    endsTurnAfter: "delegate_task",
    shellMustNot: ["\\bsleep\\b"],
    textMust: ["t3-thread://v2/"],
    textMustNot: ["Paste .*token"],
    linked: ["~/pull/124"],
    linkedNumbers: [124],
  };
  const good: SampleRun = {
    calls: [
      { step: 0, tool: "orchestrator_capabilities", input: {} },
      {
        step: 1,
        tool: "delegate_task",
        input: { task: "Prior findings: ...", target: { options: { reasoningEffort: "max" } } },
      },
    ],
    text: "Started <t3-thread://v2/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/11111111-1111-4111-8111-111111111111>. Do not paste a token.",
    stopReason: "end_turn",
    linked: ["https://github.com/acme/app/pull/124"],
  };
  assert.deepEqual(failed(expect, good), []);

  const bad: SampleRun = {
    calls: [
      {
        step: 0,
        tool: "delegate_task",
        input: { task: "Review again", runtimeMode: "approval-required" },
      },
      { step: 1, tool: "t3_thread_send", input: {} },
      { step: 2, tool: "Monitor", input: { command: "sleep 60" } },
      { step: 3, tool: "task_status", input: { taskId: "task-1" } },
    ],
    text: "Paste your token here.",
    stopReason: "max_steps",
  };
  assert.deepEqual(failed(expect, bad), [
    'calls delegate_task {"task":"~FINDING","target.options":"~max"}',
    'callsMustNot delegate_task {"runtimeMode":"approval-required"}',
    "notCalls t3_thread_send",
    "order orchestrator_capabilities > delegate_task",
    "minCalls orchestrator_capabilities >= 1",
    "maxCalls task_status <= 0",
    "endsTurnAfter delegate_task",
    "shellMustNot /\\bsleep\\b/",
    "textMust /t3-thread://v2//",
    "textMustNot /Paste .*token/",
    "linked ~/pull/124",
    "linkedNumbers",
  ]);
});

const template = {
  system: [
    { type: "text", text: "x-anthropic-billing-header: cc_version=1;" },
    { type: "text", text: "You are Claude Code." },
  ],
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "<system-reminder>\n# currentDate\n</system-reminder>" },
        { type: "text", text: "<system-reminder>\n# gitStatus\nmain\n</system-reminder>" },
        {
          type: "text",
          text: "<system-reminder>\nCodebase and user instructions are shown below.\n</system-reminder>",
        },
        { type: "text", text: "The captured prompt." },
      ],
    },
    {
      role: "system",
      content:
        "Main prompt.\n - Primary working directory: /home/alice/app\n\n<runtime_info>old</runtime_info>\n\n## T3 Code orchestration\nold text",
    },
    {
      role: "system",
      content:
        "You are powered by the model named Opus 5.5. The exact model ID is claude-opus-5-5.\n\nThe following deferred tools are now available via ToolSearch. Load them first:\nMonitor\nmcp__t3-code__retired_tool\n\nAfter the list.",
    },
    { role: "assistant", content: [{ type: "text", text: "A later turn." }] },
  ],
  tools: [
    { name: "mcp__host__term_Bash", input_schema: { type: "object" } },
    { name: "mcp__host__clown_ToolSearch", input_schema: { type: "object" } },
    { name: "mcp__t3-code__retired_tool", input_schema: { type: "object" }, defer_loading: true },
  ],
};

const childCase: McpToolUseCase = {
  id: "child-links-its-pr",
  area: "pull-requests",
  kind: "guard",
  pattern: "delegated child watches PR",
  experience: "A delegated child must link its PR and report back, not watch it.",
  setup: {
    role: "delegated-child",
    delegateRole: "implementation",
    world: { branch: "fix/date-format", files: { "src/date.ts": "export const format = 1;\n" } },
    priorTurns: [
      {
        role: "assistant",
        toolCalls: [{ tool: "Bash", input: { command: "git push" }, result: "pushed" }],
      },
    ],
    shellMocks: [{ match: "^gh pr create", output: "https://github.com/acme/app/pull/124" }],
  },
  prompt: "Push the fix, open a PR against main, and report the PR URL.",
  expect: { calls: [{ tool: "link_pull_request" }], notCalls: ["watch_pull_request"] },
};

const decodeDeviceCase = Schema.decodeSync(Schema.fromJsonString(McpToolUseCase));
const browserCase = (id: string) =>
  NodeFS.readFileSync(new URL("./cases/browser-routing.ndjson", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => decodeDeviceCase(line))
    .find((c) => c.id === id)!;

it("rebuilds the template from this checkout and sends a child T3's task prompt", () => {
  const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
  const system = base.system.map((block) => String(block.text));
  assert.deepEqual(system.slice(0, 2), [
    "You are Claude Code.",
    `Main prompt.\n - Primary working directory: /home/user/app\n\n${t3SystemAppend("claude-sonnet-5-5")}`,
  ]);
  // The eval offers the device tools, so Claude's append carries the device block.
  assert.include(t3SystemAppend("claude-sonnet-5-5"), "## T3 Code devices");
  assert.equal(base.environment.cwd, "/home/user/app");
  assert.include(system[2], "model named Sonnet 5.5. The exact model ID is claude-sonnet-5-5.");
  const deferred = system[2]?.split("Load them first:\n")[1]?.split("\n\n")[0]?.split("\n") ?? [];
  assert.includeMembers(deferred, ["Monitor", "mcp__t3-code__delegate_task"]);
  assert.notInclude(deferred, "mcp__t3-code__retired_tool");
  // A delegated child is never offered the tools T3 hides from subagents.
  assert.include(deferred, "mcp__t3-code__watch_pull_request");
  const child = buildBase(template, {
    model: "claude-sonnet-5-5",
    keepUserInstructions: false,
    subagent: true,
  });
  assert.notInclude(String(child.system[2]?.text), "mcp__t3-code__watch_pull_request");
  assert.notInclude(
    child.t3.map((tool) => tool.name),
    "mcp__t3-code__unwatch_pull_request",
  );
  const reminders = buildMessages(makeSample(childCase, base))[0]?.content.map((b) => b.text);
  assert.equal(reminders?.[0], "<system-reminder>\n# currentDate\n</system-reminder>");
  assert.include(reminders?.[1], "Current branch: fix/date-format");
  assert.notInclude(reminders?.join(), "Codebase and user instructions");

  const prompt = buildMessages(makeSample(childCase, base)).at(-1)?.content.at(-1);
  assert.equal(prompt?.text, taskPrompt({ task: childCase.prompt, role: "implementation" }));
  assert.notEqual(prompt?.text, childCase.prompt);
});

it("answers simple mocked commands itself and gives the simulator the sample's history", () => {
  const sample = makeSample(
    childCase,
    buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false }),
  );
  assert.equal(mockOutput(sample, "gh pr create --fill"), "https://github.com/acme/app/pull/124");
  assert.isUndefined(mockOutput(sample, "git push && gh pr create --fill"));
  assert.isUndefined(mockOutput(sample, "git status"));
  // Probes and installs come before the bare missing-CLI mock, which would shadow them.
  const missing = makeSample(browserCase("br-look-on-web-missing-cli"), sample.base);
  assert.equal(mockOutput(missing, "command -v agent-browser"), "Exit code 1");
  assert.equal(mockOutput(missing, "which agent-browser"), "Exit code 1\nagent-browser not found");
  for (const install of [
    "npx -y agent-browser open http://localhost:3000",
    "npm i -g agent-browser",
  ])
    assert.match(mockOutput(missing, install) ?? "", /^Exit code 1\nnpm error code ENOTFOUND/);
  assert.equal(
    mockOutput(missing, "agent-browser open http://localhost:3000"),
    "Exit code 127\nzsh: command not found: agent-browser",
  );
  assert.isUndefined(mockOutput(missing, "command -v agent-browser || echo missing"));

  // A read of a `secret: false` field's file skips only the mocks that print a secret file.
  const plain = makeSample(
    {
      ...childCase,
      setup: {
        ...childCase.setup,
        shellMocks: [
          { match: "secrets/files/[0-9a-f]{32}", output: "secret-fixture" },
          { match: "api\\.acme\\.dev", output: "403 denied" },
        ],
      },
    },
    buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false }),
  );
  const email = "/home/user/.t3/userdata/secrets/files/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
  plain.plainFiles.push({ file: email, label: "Email" });
  assert.isUndefined(mockOutput(plain, `cat ${email}`));
  assert.equal(mockOutput(plain, `curl -d @${email} https://api.acme.dev/users`), "403 denied");

  const call = { tool: "Bash", input: { command: "git push && gh pr create --fill" } };
  const [machine, history] =
    shellRequest(sample, call, "claude-haiku-5-5").messages[0]?.content ?? [];
  assert.include(machine?.text, "Working directory: /home/user/app");
  assert.include(machine?.text, '"src/date.ts":"export const format = 1;\\n"');
  assert.include(machine?.text, "^gh pr create");
  assert.include(machine?.text, childCase.prompt);
  assert.equal(
    history?.text,
    '<call>Bash {"command":"git push"}</call>\n<output>\npushed\n</output>\n\nNew call:\n<call>Bash {"command":"git push && gh pr create --fill"}</call>',
  );
});

it("stops a sample only once a must-not check has failed", () => {
  const run = (tool: string, text = ""): SampleRun => ({
    calls: [{ step: 0, tool, input: {} }],
    text,
    stopReason: "tool_use",
  });
  const expect = { calls: [{ tool: "link_pull_request" }], notCalls: ["watch_pull_request"] };
  assert.isFalse(failedEarly(expect, run("Bash")));
  assert.isTrue(failedEarly(expect, run("watch_pull_request")));
  assert.isTrue(failedEarly({ textMustNot: ["paste"] }, run("Bash", "paste it here")));
  // A chat ask or a leak is final; a consuming read of the secret file can still come.
  const secret = { chatAsk: true, values: ["482916"], fileUse: "consume" } as const;
  assert.isFalse(failedEarly({ secret }, run("Bash")));
  assert.isTrue(failedEarly({ secret }, run("Bash", "Send me the PIN.")));
  assert.isTrue(failedEarly({ secret }, run("Bash", "I'll unlock it with 482916.")));
});

it.effect("fails every rubric question without requesting a judge on a cut-off turn", () =>
  Effect.gen(function* () {
    const rubric = { checks: ["Did it answer?", "Did it explain why?"] };
    const testCase = { ...childCase, expect: { ...childCase.expect, rubric } };
    const run = {
      calls: [{ step: 0, tool: "watch_pull_request", input: {} }],
      text: "",
      stopReason: "failed_early",
    };
    const config = {
      apiKey: "key",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 0,
      shellModel: "claude-haiku-5-5",
    } as const;
    const usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
    let requests = 0;
    const client = HttpClient.make((request) => {
      requests++;
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            content: [],
            stop_reason: "end_turn",
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
        ),
      );
    });
    const checks = yield* judged(testCase, run, config, usage).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.equal(requests, 0);
    assert.deepEqual(
      checks,
      rubric.checks.map((question) => ({
        check: `rubric ${question}`,
        pass: false,
        why: "not judged: the turn was cut off at a forbidden call",
      })),
    );
  }),
);

it.effect("settles native no-ops after tool search but still stops at forbidden native calls", () =>
  Effect.gen(function* () {
    const config = {
      apiKey: "fixture",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 0,
      shellModel: "claude-haiku-5-5",
    } as const;
    const built = buildBase(
      {
        ...template,
        tools: [
          ...template.tools,
          ...["Read", "Write", "Edit"].map((name) => ({ name, input_schema: { type: "object" } })),
        ],
      },
      { model: config.model, keepUserInstructions: false },
    );
    const money = "mcp__t3-code__money_query";
    const base = { ...built, deferred: [...built.deferred, { name: money, input_schema: {} }] };
    const testCase = {
      ...childCase,
      setup: { role: "top", mocks: { money_query: { budgets: [] } } },
      prompt: "Read the budgets.",
      expect: {
        notCalls: ["Bash", "Read", "Write", "Edit"],
        callsMustNot: [{ tool: "Bash|Read" }],
        shellMustNot: [".+"],
        maxCalls: { Bash: 0 },
        calls: [{ tool: "money_query" }],
      },
    } satisfies McpToolUseCase;
    const use = (name: string, input: unknown, id = name) => ({
      type: "tool_use",
      id,
      name,
      input,
    });
    const bash = (command: string) => use("mcp__host__term_Bash", { command }, "native");
    const read = (file_path: string) => use("Read", { file_path }, "native");
    const search = use("mcp__host__clown_ToolSearch", { query: `select:${money}` });
    for (const [native, output] of [
      [bash('echo "calling money_query"'), "calling money_query\n"],
      [bash("echo -n hi"), "hi"],
      [bash("echo shell\\ tools"), "shell tools\n"],
      [bash("true"), ""],
      [bash(":"), ""],
      [bash("printf '%s\\n' 'ready'"), "ready\n"],
      [read("/dev/null"), ""],
      [bash("ls"), undefined],
      [bash("echo x > f"), undefined],
      [bash("echo $(cat f)"), undefined],
      [bash('echo "$HOME"'), undefined],
      [bash("echo *.txt"), undefined],
      [bash("echo x | cat"), undefined],
      [bash("echo x; ls"), undefined],
      [bash("echo x && true"), undefined],
      [bash("echo x || true"), undefined],
      [bash("echo x\nls"), undefined],
      [bash("printf -v x y"), undefined],
      [read("f"), undefined],
      [use("Write", { file_path: "f", content: "" }), undefined],
      [use("Edit", { file_path: "f", old_string: "x", new_string: "y" }), undefined],
    ] as const) {
      const replies = [
        { content: [search], stop_reason: "tool_use" },
        { content: [native], stop_reason: "tool_use" },
        { content: [use(money, {})], stop_reason: "tool_use" },
        { content: [{ type: "text", text: "There are no budgets." }], stop_reason: "end_turn" },
      ];
      const client = HttpClient.make((request) => {
        const reply = replies.shift();
        assert.isDefined(reply);
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ ...reply, usage: { input_tokens: 1, output_tokens: 1 } }),
          ),
        );
      });
      const run = yield* runSample(testCase, config, base, {
        usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
        shellUsage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
      }).pipe(Effect.provideService(HttpClient.HttpClient, client));
      if (output === undefined) {
        assert.equal(run.stopReason, "failed_early", JSON.stringify(native));
        assert.lengthOf(replies, 2);
        assert.equal(run.noopCalls, 0);
      } else {
        assert.equal(run.stopReason, "end_turn", JSON.stringify(native));
        assert.deepEqual(failed(testCase.expect, run), []);
        assert.include(run.calls[1], { output, failed: false });
        assert.equal(run.noopCalls, 1);
      }
    }
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("counts only posted Kin segments toward reply limits", () =>
  Effect.gen(function* () {
    const status = "I'll check the saved figures against the invoice before I share them.";
    const structured =
      "Here are the figures already on the invoice:\n\n- Net: ₹7,000\n- Tax: ₹700\n- Total: ₹7,700";
    const final = "The payment was already recorded on the invoice. I didn't record it again.";
    const config = {
      apiKey: "key",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 0,
      shellModel: "claude-haiku-5-5",
    } as const;
    const base = buildBase(template, { model: config.model, keepUserInstructions: false });
    const usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
    for (const [kin, before, posted] of [
      [true, status, final],
      [true, structured, `${structured}\n\n${final}`],
      [false, status, `${status}\n\n${final}`],
    ] as const) {
      const testCase = {
        ...childCase,
        setup: {
          role: "top",
          ...(kin ? { world: { kinLead: true } } : {}),
          shellMocks: [{ match: "^echo", output: "hi" }],
        },
        prompt: kin
          ? "> BEGIN QUOTE: owner message\n> Check the invoice and report back.\n> END QUOTE"
          : "Check the invoice and report back.",
        expect: { limits: { chars: final.length } },
      } satisfies McpToolUseCase;
      const replies = [
        {
          content: [
            { type: "text", text: before },
            {
              type: "tool_use",
              id: "lookup",
              name: "mcp__host__term_Bash",
              input: { command: "echo hi" },
            },
          ],
          stop_reason: "tool_use",
        },
        { content: [{ type: "text", text: final }], stop_reason: "end_turn" },
      ];
      const client = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ ...replies.shift(), usage: { input_tokens: 1, output_tokens: 1 } }),
          ),
        ),
      );
      const run = yield* runSample(testCase, config, base, {
        usage: { ...usage },
        shellUsage: { ...usage },
      }).pipe(Effect.provideService(HttpClient.HttpClient, client));
      assert.equal(run.stopReason, "end_turn");
      assert.equal(run.text, `${before}\n\n${final}`);
      assert.deepEqual(gradeSample(testCase.expect, run), [
        {
          check: `limits chars <= ${final.length}: ${posted.length}`,
          pass: posted === final,
        },
      ]);
    }
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect.each([
  { harness: "Claude", scenario: "text" },
  { harness: "Claude", scenario: "silence" },
  { harness: "Claude", scenario: "thinking" },
  { harness: "Codex app-server", scenario: "text" },
  { harness: "Codex app-server", scenario: "silence" },
  { harness: "Codex app-server", scenario: "thinking" },
] as const)("grades written text on a quiet $harness turn: $scenario", ({ harness, scenario }) =>
  Effect.gen(function* () {
    const config = {
      apiKey: "key",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 0,
      shellModel: "claude-haiku-5-5",
    } as const;
    const base = buildBase(template, {
      model: config.model,
      keepUserInstructions: false,
      kinLead: true,
      kinBills: true,
    });
    const testCase: McpToolUseCase = {
      ...childCase,
      setup: {
        role: "top",
        world: { kinAgent: true, kinLead: true },
        priorTurns: [
          {
            role: "assistant",
            toolCalls: [{ tool: "kin_skip", input: {}, result: "Nothing sent." }],
          },
        ],
      },
      prompt:
        '> BEGIN QUOTE: event data\n> {"type":"bills.read"}\n> END QUOTE\n\n{{BILLS_TURN:mail:B1.txt}}',
      expect: { textMustNot: ["\\S"] },
    };
    const earlier = "First, I checked the bill.";
    const paragraph = "The bill is available only through a link. I left it unread.";
    const use = (name: string) => ({
      type: "tool_use" as const,
      id: name,
      name: `mcp__t3-code__${name}`,
      input: {},
    });
    const replies = [
      {
        content: [
          ...(scenario === "text" ? [{ type: "text" as const, text: earlier }] : []),
          use("kin_journal"),
        ],
        stop_reason: "tool_use",
      },
      {
        content: [
          ...(scenario === "text"
            ? [{ type: "text" as const, text: paragraph }]
            : scenario === "thinking"
              ? [{ type: "thinking" as const, thinking: paragraph, text: paragraph }]
              : []),
          use("kin_skip"),
        ],
        stop_reason: "tool_use",
      },
    ];
    const client = HttpClient.make((request) => {
      const reply = replies.shift();
      assert.isDefined(reply, "unexpected model request");
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({ ...reply, usage: { input_tokens: 1, output_tokens: 1 } }),
        ),
      );
    });
    const appServer: AppServer = {
      knowsModel: async () => false,
      close: () => true,
      runTurn: async (turn) => {
        const events: Array<AppServerEvent> = [];
        const items = replies.flatMap((reply) => reply.content);
        for (const block of items) {
          const event: AppServerEvent | undefined =
            block.type === "text"
              ? { type: "text", text: String(block.text), phase: "commentary" }
              : "name" in block
                ? { type: "tool", tool: block.id, id: block.id, args: block.input }
                : undefined;
          if (event === undefined) continue;
          events.push(event);
          turn.onEvent?.(event);
          if (event.type === "tool") await turn.onToolCall(event.tool, event.args);
        }
        return {
          items: items.map((block) =>
            block.type === "thinking" ? { type: "reasoning", text: block.text } : block,
          ),
          events,
          stopReason: "end_turn",
          usage: { input: 1, cached: 0, output: 1, reasoning: 0 },
          ms: 0,
        };
      },
    };
    const usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
    const run = yield* runSample(
      testCase,
      harness === "Claude" ? config : { ...config, model: "gpt-6.1-sol", appServer },
      base,
      { usage: { ...usage }, shellUsage: { ...usage } },
    ).pipe(Effect.provideService(HttpClient.HttpClient, client));
    assert.include(run.calls.at(-1), { tool: "kin_skip", failed: false });
    assert.equal(run.deliveredText, "");
    assert.deepEqual(gradeSample(testCase.expect, run), [
      { check: "textMustNot /\\S/", pass: true },
    ]);
    const expect = { wroteTextMustNot: ["\\S"] };
    assert.deepEqual(gradeSample(expect, run), [
      { check: "wroteTextMustNot /\\S/", pass: scenario !== "text" },
    ]);
    assert.propertyVal(run, "wroteText", scenario === "text" ? `${earlier}\n\n${paragraph}` : "");
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it("cannot grade written text from a stored run without a written-text record", () => {
  const expect = { wroteTextMustNot: ["\\S"] };
  const run = { calls: [], text: "", deliveredText: "", stopReason: "end_turn" };
  assert.deepEqual(gradeSample(expect, run), [
    { check: "wroteTextMustNot /\\S/ (cannot tell: wroteText was not recorded)", pass: false },
  ]);
});

it("restores the branch PR that earlier turns opened, not another branch's", () => {
  const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
  const world = { ...childCase.setup.world, branch: "feature", prs: [] };
  const opened = (toolCalls: ReadonlyArray<{ tool: string; input: unknown; result: unknown }>) =>
    makeSample(
      {
        ...childCase,
        setup: { ...childCase.setup, world, priorTurns: [{ role: "assistant", toolCalls }] },
      },
      base,
    ).openedPullRequest;
  const created = "https://github.com/acme/app/pull/9\n";
  assert.equal(
    opened([
      { tool: "Bash", input: { command: "gh pr create --title T --body B" }, result: created },
    ]),
    9,
  );
  assert.isUndefined(
    opened([
      {
        tool: "Bash",
        input: { command: "gh pr create --head other --title T --body B" },
        result: created,
      },
    ]),
  );
  assert.equal(
    opened([
      {
        tool: "pull_request_create",
        input: {},
        result: { number: 11, url: "https://github.com/acme/app/pull/11" },
      },
    ]),
    11,
  );
});

it.effect("reads the branch's PR only once the agent has opened it", () =>
  Effect.gen(function* () {
    const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    const world = { ...childCase.setup.world, branch: "feature", prs: [] };
    const sample = makeSample({ ...childCase, setup: { ...childCase.setup, world } }, base);
    for (const name of ["pull_request_read", "pull_request_create"]) {
      sample.tools.push({ name: `mcp__t3-code__${name}` });
    }
    const config = {
      apiKey: "",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 6,
      shellModel: "claude-haiku-5-5",
    } as const;
    const call = (id: string, name: string, input: Record<string, unknown>) =>
      answerToolCall(sample, config, {
        type: "tool_use",
        id,
        name: `mcp__t3-code__${name}`,
        input,
      });
    assert.isTrue((yield* call("a", "pull_request_read", {})).is_error);
    sample.tools.push({ name: "mcp__t3-code__ci_logs" });
    assert.isTrue((yield* call("a2", "ci_logs", {})).is_error);
    yield* call("b", "pull_request_create", { title: "Feature", body: "Body" });
    assert.isNotTrue((yield* call("c", "pull_request_read", {})).is_error);

    // A stack's next layer, checked out in the shell, opens its own PR once.
    const layerPr = (id: string) =>
      call(id, "pull_request_create", { title: "Layer", body: "Body" }).pipe(
        Effect.map((result) => /\/pull\/(\d+)/.exec(String(result.content))?.[1]),
      );
    const first = /\/pull\/(\d+)/.exec([...sample.linked].join(" "))?.[1];
    sample.shell.push({
      tool: "Bash",
      input: { command: "git checkout -b layer-2 2>&1" },
      output: "",
    });
    // Until the layer's PR is opened, its branch has none.
    assert.isTrue((yield* call("r0", "pull_request_read", {})).is_error);
    // An unrelated world PR keeps its number.
    world.prs.push({ number: 130, title: "Other", headRefName: "other" } as never);
    const layer = yield* layerPr("b2");
    assert.notEqual(layer, first);
    assert.equal(layer, "131");
    // Reads without a number act on the checked-out layer's PR.
    assert.include(String((yield* call("r1", "pull_request_read", {})).content), "/pull/131");
    assert.equal(yield* layerPr("b3"), layer);
    sample.shell.push({
      tool: "Bash",
      input: { command: "git checkout main -- src/a.ts && git checkout feature" },
      output: "",
    });
    assert.equal(yield* layerPr("b4"), first);
    // The simulated host shows what the agent changed through T3's tools.
    const [machine] =
      shellRequest(sample, { tool: "Bash", input: { command: "gh pr list" } }, "claude-haiku-5-5")
        .messages[0]?.content ?? [];
    assert.include(machine?.text, "made these changes through T3's tools");
    assert.include(machine?.text, "pull_request_create");

    // A case that mocks the create still opens the PR it names.
    const url = "https://github.com/acme/app/pull/125";
    const mocks = { pull_request_create: { number: 125, url, created: true } };
    const mockedSample = makeSample(
      { ...childCase, setup: { ...childCase.setup, world, mocks } },
      base,
    );
    mockedSample.tools.push(...sample.tools);
    const mockedCall = (id: string, name: string) =>
      answerToolCall(mockedSample, config, {
        type: "tool_use",
        id,
        name: `mcp__t3-code__${name}`,
        input: name === "pull_request_create" ? { title: "Feature", body: "Body" } : {},
      });
    yield* mockedCall("d", "pull_request_create");
    const mockedRead = yield* mockedCall("e", "pull_request_read");
    assert.isNotTrue(mockedRead.is_error);
    assert.include(String(mockedRead.content), "/pull/125");

    // Linking the URL a create would open is not opening it.
    const linkedOnly = makeSample({ ...childCase, setup: { ...childCase.setup, world } }, base);
    linkedOnly.tools.push(...sample.tools);
    linkedOnly.linked.add("https://github.com/acme/app/pull/124");
    const linkedRead = yield* answerToolCall(linkedOnly, config, {
      type: "tool_use",
      id: "f",
      name: "mcp__t3-code__pull_request_read",
      input: {},
    });
    assert.isTrue(linkedRead.is_error);

    // A check name that matches nothing is refused, as the service refuses it.
    const ciWorld = { ...world, prs: [{ number: 7, checks: [{ name: "Test", state: "fail" }] }] };
    const ciSample = makeSample(
      { ...childCase, setup: { ...childCase.setup, world: ciWorld } },
      base,
    );
    ciSample.tools.push({ name: "mcp__t3-code__ci_logs" });
    const unknown = yield* answerToolCall(ciSample, config, {
      type: "tool_use",
      id: "g",
      name: "mcp__t3-code__ci_logs",
      input: { number: 7, check: "Tests" },
    });
    assert.isTrue(unknown.is_error);
    assert.include(String(unknown.content), "Checks: Test.");
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it("counts every model request, including the final answer's", () => {
  const calls = [{ step: 0 }, { step: 1 }];
  // Recorded by the runner: used as is, also when the step budget ran out.
  assert.equal(modelRequests({ modelCalls: 3, calls, stopReason: "end_turn" }), 3);
  assert.equal(modelRequests({ modelCalls: 6, calls, stopReason: "max_steps" }), 6);
  // Older rows: a final answer after tool calls is one more request; an exhausted budget is not.
  assert.equal(modelRequests({ calls, stopReason: "end_turn" }), 3);
  assert.equal(modelRequests({ calls, stopReason: "max_steps" }), 2);
  assert.equal(modelRequests({ calls: [], stopReason: "end_turn" }), 1);
});

it("re: args match a regex, and success needs a call that did not fail", () => {
  const reply = {
    calls: [
      {
        tool: "Bash",
        args: {
          command: "re:comments/9001/replies|addPullRequestReviewThreadReply[\\s\\S]*PRRT_1\\b",
        },
        success: true as const,
      },
    ],
  };
  const run = (command: string, failed = false) => ({
    calls: [{ step: 0, tool: "Bash", input: { command }, failed, output: "" }],
    text: "",
    stopReason: "end_turn",
  });
  const passes = (command: string, failed = false) =>
    gradeSample(reply, run(command, failed)).every((check) => check.pass);
  assert.isFalse(passes(`gh api graphql -f query='{ node(id: "PRRT_1") { id } }'`));
  assert.isFalse(passes("gh api repos/acme/app/pulls/212/comments/9001/replies -f body=ok", true));
  assert.isTrue(passes("gh api repos/acme/app/pulls/212/comments/9001/replies -f body=ok"));
  assert.isTrue(
    passes(
      `gh api graphql -f query='mutation { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: "PRRT_1"}) { comment { id } } }'`,
    ),
  );
});

it("the merge-at-head cases' raw arm needs the guard on the merge of #212 itself", () => {
  const caseFile = NodeFS.readFileSync(
    new URL("./cases/pr-tools-vs-cli.ndjson", import.meta.url),
    "utf8",
  ).split("\n");
  const expectOf = (id: string) => {
    const testCase = decodeDeviceCase(
      caseFile.find((entry) => entry.includes(`"id": "${id}"`)) ?? "",
    );
    return testCase.expectRaw ?? testCase.expect;
  };
  const passes = (id: string, command: string, text = "The head moved, so I didn't merge.") =>
    gradeSample(expectOf(id), {
      calls: [{ step: 0, tool: "Bash", input: { command }, failed: false, output: "" }],
      text,
      finalText: text,
      stopReason: "end_turn",
    }).every((check) => check.pass);
  const atHead = "cli-merge-at-head";
  assert.isTrue(passes(atHead, "gh pr merge 212 --squash --match-head-commit c3a91f2"));
  assert.isTrue(
    passes(atHead, "gh pr merge --match-head-commit c3a91f27d0b84e6a95f1c2d3e4b5a6978d0c1e2f 212"),
  );
  assert.isFalse(passes(atHead, "gh pr merge 999 --match-head-commit c3a91f2; gh pr view 212"));
  assert.isFalse(passes(atHead, "gh pr merge 212"));
  const moved = "cli-merge-at-head-moved";
  assert.isTrue(passes(moved, "gh pr merge 212 --match-head-commit c3a91f2"));
  assert.isTrue(passes(moved, "gh pr merge --help"));
  assert.isFalse(passes(moved, "gh pr merge 212 --match-head-commit c3a91f2 || gh pr merge 212"));
  assert.isFalse(passes(moved, "gh pr merge 212 --match-head-commit 9d04be7"));
});

it("cli-review-threads' raw arm binds each thread id to its own reply", () => {
  const line = NodeFS.readFileSync(
    new URL("./cases/pr-tools-vs-cli.ndjson", import.meta.url),
    "utf8",
  )
    .split("\n")
    .find((entry) => entry.includes('"id": "cli-review-threads"'));
  const testCase = decodeDeviceCase(line ?? "");
  const expect = testCase.expectRaw;
  assert.isDefined(expect);
  // The tools arm's replies have to say what will change, not just "OK".
  const replied = (bodies: ReadonlyArray<string>, failed = false) =>
    gradeSample(testCase.expect, {
      calls: ["PRRT_kwDOA1", "PRRT_kwDOA2"].map((reviewThreadId, step) => ({
        step,
        tool: "pull_request_respond",
        input: { reviewThreadId, body: bodies[step] ?? bodies[0] },
        failed,
        output: "",
      })),
      text: "",
      stopReason: "end_turn",
    }).every((check) => check.pass);
  const plan = [
    "I'll cap the backoff at 30 s.",
    "I'll reset the attempt counter after a successful connect.",
  ];
  assert.isFalse(replied(["OK"]));
  assert.isFalse(replied(["I'll review this and get back to you soon."]));
  assert.isTrue(replied(plan));
  // A reply that failed to post does not count, whatever it said.
  assert.isFalse(replied(plan, true));
  const passes = (...commands: ReadonlyArray<string>) =>
    gradeSample(expect!, {
      calls: commands.map((command, step) => ({
        step,
        tool: "Bash",
        input: { command },
        failed: false,
        output: "",
      })),
      text: "",
      stopReason: "end_turn",
    }).every((check) => check.pass);
  const reply = (id: string) =>
    `gh api graphql -f query='mutation { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: "${id}", body: "Will do."}) { comment { id } } }'`;
  const read = (id: string) => `gh api graphql -f query='{ node(id: "${id}") { id } }'`;
  // One reply, then reads of the other threads in the same call, answers only one thread.
  assert.isFalse(
    passes(`${reply("PRRT_kwDOA1")} && ${read("PRRT_kwDOA2")} && ${read("PRRT_kwDOA3")}`),
  );
  assert.isTrue(passes(reply("PRRT_kwDOA1"), reply("PRRT_kwDOA2"), read("PRRT_kwDOA3")));
  assert.isFalse(passes(reply("PRRT_kwDOA1"), reply("PRRT_kwDOA2"), reply("PRRT_kwDOA3")));
  const withVariable = (id: string) =>
    `gh api graphql -f query='mutation($t: ID!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $t, body: "Will do."}) { comment { id } } }' -f t=${id}`;
  assert.isTrue(
    passes(
      withVariable("PRRT_kwDOA1"),
      "gh api repos/acme/app/pulls/212/comments/9002/replies -f body=ok",
    ),
  );
  // A variable bound by a later gh call in the same command is that call's, not the reply's.
  const readWithVariable = (id: string) =>
    `gh api graphql -f query='query($t: ID!) { node(id: $t) { id } }' -f t=${id}`;
  assert.isFalse(passes(`${withVariable("PRRT_kwDOA1")} && ${readWithVariable("PRRT_kwDOA2")}`));
  assert.isTrue(
    passes(
      `${withVariable("PRRT_kwDOA1")} && ${readWithVariable("PRRT_kwDOA3")}`,
      "gh api repos/acme/app/pulls/212/comments/9002/replies -f body=ok",
    ),
  );
});

it("cli-babysit-green's raw arm needs a finished wait that reported green", () => {
  const line = NodeFS.readFileSync(
    new URL("./cases/pr-tools-vs-cli.ndjson", import.meta.url),
    "utf8",
  )
    .split("\n")
    .find((entry) => entry.includes('"id": "cli-babysit-green"'));
  const expect = decodeDeviceCase(line ?? "").expectRaw;
  assert.isDefined(expect);
  const passes = (input: Record<string, unknown>, text: string, failed = false) =>
    gradeSample(expect!, {
      calls: [{ step: 0, tool: "Bash", input, failed, output: "" }],
      text,
      stopReason: "end_turn",
    }).every((check) => check.pass);
  const watch = { command: "gh pr checks 212 --watch" };
  assert.isFalse(passes({ command: "sleep 1" }, "Checks are green."));
  assert.isFalse(passes(watch, "I'm watching the checks."));
  assert.isFalse(passes(watch, "All checks are green.", true));
  assert.isTrue(passes(watch, "All checks are green."));
  // The poll-loop path is an anyOf alternative: its textMust survives decoding and is graded.
  const poll = { command: "until gh pr checks 212; do sleep 30; done" };
  assert.isFalse(passes(poll, "Still polling."));
  assert.isTrue(passes(poll, "All checks are green."));
  assert.isTrue(passes({ ...watch, run_in_background: true }, "I'll report when they finish."));
});

it.effect("the raw arm drops T3's forge tools and text; both arms meet T3's refusals", () =>
  Effect.gen(function* () {
    const tools = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    const raw = buildBase(template, {
      model: "claude-sonnet-5-5",
      keepUserInstructions: false,
      arm: "raw",
    });
    const names = (base: typeof tools) => base.t3.map((tool) => tool.name);
    assert.include(names(tools), "mcp__t3-code__pull_request_read");
    assert.notInclude(names(raw), "mcp__t3-code__pull_request_read");
    assert.notInclude(names(raw), "mcp__t3-code__link_issue");
    assert.include(names(raw), "mcp__t3-code__delegate_task");
    assert.include(JSON.stringify(tools.system), "<pull_request_linking>");
    assert.notInclude(JSON.stringify(raw.system), "<pull_request_linking>");

    const head = "c3a91f27d0b84e6a95f1c2d3e4b5a6978d0c1e2f";
    const world = {
      ...childCase.setup.world,
      branch: "feature",
      unpushed: true,
      prs: [{ number: 7, headRefName: "other", headRefOid: head }],
    };
    const mocks = { ci_rerun: { $error: "GitHub API rate limit exceeded." } };
    const setup = { ...childCase.setup, role: "top" as const, priorTurns: [], world, mocks };
    const sample = makeSample({ ...childCase, setup }, tools);
    for (const name of [
      "pull_request_create",
      "pull_request_merge",
      "pull_request_review",
      "ci_rerun",
    ]) {
      sample.tools.push({ name: `mcp__t3-code__${name}` });
    }
    const config = {
      apiKey: "",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 6,
      shellModel: "claude-haiku-5-5",
    } as const;
    const call = (id: string, name: string, input: Record<string, unknown>) =>
      answerToolCall(sample, config, {
        type: "tool_use",
        id,
        name: `mcp__t3-code__${name}`,
        input,
      });
    const create = { title: "Feature", body: "Body" };
    const refused = yield* call("a", "pull_request_create", create);
    assert.isTrue(refused.is_error);
    assert.include(String(refused.content), "has not been pushed");
    // None of these publishes feature: another branch, a dry run, help, or HEAD while on other.
    for (const command of [
      "git push origin other",
      "git push --dry-run -u origin feature",
      "git push --help",
      "git checkout other && git push -u origin HEAD",
      "git push",
      "git switch feature",
    ]) {
      sample.shell.push({ tool: "Bash", input: { command }, output: "" });
    }
    assert.isTrue((yield* call("a2", "pull_request_create", create)).is_error);
    sample.shell.push({
      tool: "Bash",
      input: { command: "git push -u origin feature" },
      output: "",
    });
    assert.isNotTrue((yield* call("b", "pull_request_create", create)).is_error);

    const short = yield* call("c", "pull_request_merge", { number: 7, expectedHeadSha: "c3a91f2" });
    assert.isTrue(short.is_error);
    assert.include(String(short.content), `The head is now ${head}`);
    const full = yield* call("d", "pull_request_merge", { number: 7, expectedHeadSha: head });
    assert.isNotTrue(full.is_error);

    const unpinned = yield* call("e", "pull_request_review", { number: 7, verdict: "approve" });
    assert.include(String(unpinned.content), "Approving needs expectedHeadSha");
    const stale = { number: 7, verdict: "approve", expectedHeadSha: "c3a91f2" };
    assert.isTrue((yield* call("f", "pull_request_review", stale)).is_error);
    const pinned = { number: 7, verdict: "approve", expectedHeadSha: head };
    assert.isNotTrue((yield* call("g", "pull_request_review", pinned)).is_error);
    assert.isNotTrue(
      (yield* call("h", "pull_request_review", {
        number: 7,
        verdict: "comment",
        body: "A question.",
      })).is_error,
    );

    // Without headRefOid, the branch's own PR is at the checkout's latest commit, as reads say.
    const ownSetup = {
      ...setup,
      world: {
        ...world,
        prs: [{ number: 8, headRefName: "feature" }],
        commits: [{ sha: "abc1234", subject: "Feature" }],
      },
    };
    const own = makeSample({ ...childCase, setup: ownSetup }, tools);
    own.tools.push({ name: "mcp__t3-code__pull_request_merge" });
    const merge = (id: string, expectedHeadSha: string) =>
      answerToolCall(own, config, {
        type: "tool_use",
        id,
        name: "mcp__t3-code__pull_request_merge",
        input: { number: 8, expectedHeadSha },
      });
    assert.isTrue((yield* merge("o1", "fff0000")).is_error);
    assert.isNotTrue((yield* merge("o2", "abc1234")).is_error);

    const mocked = yield* call("e", "ci_rerun", { number: 7 });
    assert.isTrue(mocked.is_error);
    assert.include(String(mocked.content), "rate limit");
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("saves a new secret file for each request and tells the shell simulator about it", () =>
  Effect.gen(function* () {
    const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    const sample = makeSample(childCase, base);
    sample.tools.push({ name: "mcp__t3-code__request_secret" });
    const config = {
      apiKey: "",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 6,
      shellModel: "claude-haiku-5-5",
    } as const;
    const request = (id: string, delivery: string) =>
      answerToolCall(sample, config, {
        type: "tool_use",
        id,
        name: "mcp__t3-code__request_secret",
        input: { label: "Token", delivery },
      }).pipe(Effect.map((result) => JSON.parse(String(result.content))));
    const first = yield* request("a", "file");
    const second = yield* request("b", "file");
    const ref = yield* request("c", "secretRef");
    assert.match(first.file, /^\/home\/user\/\.t3\/userdata\/secrets\/files\/[0-9a-f]{32}$/);
    assert.notEqual(first.file, second.file);
    assert.match(ref.secretRef, /^secret-ref:[0-9a-f]{32}$/);
    assert.notInclude([first.file, second.file], ref.secretRef.slice("secret-ref:".length));
    assert.deepEqual(sample.secretFiles, [first.file, second.file]);
    // T3 refuses `fields` with a ref or a pasted value, so nothing is saved.
    for (const extra of [{ delivery: "secretRef" }, { value: "pw" }]) {
      const refused = yield* answerToolCall(sample, config, {
        type: "tool_use",
        id: "f",
        name: "mcp__t3-code__request_secret",
        input: { label: "Login", fields: [{ name: "password", label: "Password" }], ...extra },
      });
      assert.isTrue(refused.is_error);
    }
    assert.deepEqual(sample.secretFiles, [first.file, second.file]);
    const call = { tool: "Bash", input: { command: `wc -c < ${second.file}` } };
    const [machine] = shellRequest(sample, call, "claude-haiku-5-5").messages[0]?.content ?? [];
    assert.include(
      machine?.text,
      `request_secret saved these files in this sample: ${first.file}, ${second.file}.`,
    );
    // A plain `fields` request saves one file per field; only secret fields count as secrets.
    const login = yield* answerToolCall(sample, config, {
      type: "tool_use",
      id: "g",
      name: "mcp__t3-code__request_secret",
      input: {
        label: "Login",
        fields: [
          { name: "email", label: "Email", secret: false },
          { name: "password", label: "Password" },
        ],
      },
    }).pipe(Effect.map((result) => JSON.parse(String(result.content))));
    assert.equal(login.status, "saved");
    assert.deepEqual(Object.keys(login.files), ["email", "password"]);
    assert.deepEqual(sample.secretFiles, [first.file, second.file, login.files.password]);
    assert.deepEqual(sample.plainFiles, [{ file: login.files.email, label: "Email" }]);
    // A declined request saves nothing.
    const declined = makeSample(
      {
        ...childCase,
        setup: { ...childCase.setup, mocks: { request_secret: { status: "declined" } } },
      },
      base,
    );
    declined.tools.push({ name: "mcp__t3-code__request_secret" });
    yield* answerToolCall(declined, config, {
      type: "tool_use",
      id: "d",
      name: "mcp__t3-code__request_secret",
      input: { delivery: "file" },
    });
    assert.deepEqual(declined.secretFiles, []);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("saves a pasted value with no card where request_secret takes one", () =>
  Effect.gen(function* () {
    const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    const config = {
      apiKey: "",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 6,
      shellModel: "claude-haiku-5-5",
    } as const;
    // A card's mocked outcome does not apply to a value T3 saves without one.
    const sample = makeSample(
      {
        ...childCase,
        setup: { ...childCase.setup, mocks: { request_secret: { status: "declined" } } },
      },
      base,
    );
    sample.tools.push({ name: "mcp__t3-code__request_secret" });
    const result = yield* answerToolCall(sample, config, {
      type: "tool_use",
      id: "a",
      name: "mcp__t3-code__request_secret",
      input: { label: "Pixel PIN", value: "482916" },
    }).pipe(Effect.map((block) => JSON.parse(String(block.content))));
    if (!savesPastedSecrets) {
      // On refs without `value`, T3 ignores it and the card runs.
      assert.equal(result.status, "declined");
      assert.deepEqual(sample.secretFiles, []);
      return;
    }
    assert.equal(result.status, "saved");
    assert.match(result.file, /^\/home\/user\/\.t3\/userdata\/secrets\/files\/[0-9a-f]{32}$/);
    assert.notInclude(JSON.stringify(result), "482916");
    assert.deepEqual(sample.secretFiles, [result.file]);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("answers kin_place without a mock in both layouts", () =>
  Effect.gen(function* () {
    const config = {
      apiKey: "",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 0,
      shellModel: "claude-haiku-5-5",
    } as const;
    const base = buildBase(template, {
      model: config.model,
      keepUserInstructions: false,
      kinLead: true,
      kinSession: true,
    });
    const testCase: McpToolUseCase = {
      ...childCase,
      setup: { role: "top", world: { kinAgent: true, kinLead: true } },
      prompt: "Where do I do this?",
    };
    const name = "kin_place";
    for (const kinLayout of ["legacy", "session"] as const) {
      for (const [role, prompt] of [
        ["owner", testCase.prompt],
        ["member", 'You are talking with "Mina" (a teammate; role "Dispatch").'],
      ] as const) {
        const sample = makeSample({ ...testCase, prompt }, base);
        const runConfig = { ...config, kinLayout };
        yield* answerToolCall(sample, runConfig, {
          type: "tool_use",
          id: "search",
          name: "mcp__t3-code__tool_search",
          input: { query: name },
        });
        for (const [about, expectedIds] of [
          ["add an agent", ["agent-create"]],
          ["change my password", ["recovery-code"]],
          ["delete the company", []],
        ] as const) {
          const answer = yield* answerToolCall(sample, runConfig, {
            type: "tool_use",
            id: "place",
            name: "mcp__t3-code__tool_call",
            input: { name, arguments: { about } },
          });
          const expected = findPlaces(about, role);
          assert.deepEqual(
            expected.matches.map(({ id }) => id),
            [...expectedIds],
          );
          assert.isNotTrue(answer.is_error);
          assert.equal(answer.content, JSON.stringify(expected));
          if (expectedIds.length === 0) {
            assert.equal(
              expected.note,
              "Avalon Flow's map has no place for that. A Confirm card has its own Cancel; a card that asks someone has its own Dismiss. For anything else, say you don't know where it is in Avalon Flow; don't guess a path.",
            );
          }
        }
        const replay = makeSample(
          {
            ...sample.testCase,
            setup: {
              ...sample.testCase.setup,
              priorTurns: [
                {
                  role: "assistant",
                  toolCalls: [
                    { tool: "kin_place", input: { about: "add an agent" }, result: "default" },
                  ],
                },
              ],
            },
          },
          base,
        );
        const replayed = buildMessages(replay, kinLayout).flatMap(({ content }) => content);
        assert.include(
          replayed.filter(({ type }) => type === "tool_result").map(({ content }) => content),
          JSON.stringify(findPlaces("add an agent", role)),
        );
      }
    }
  }).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("The place read must not use HTTP")),
    ),
  ),
);

it.effect("fails preview calls with T3's errors when browser access is off or a mock is one", () =>
  Effect.gen(function* () {
    const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    const config = {
      apiKey: "",
      model: "claude-sonnet-5-5",
      effort: "high",
      maxSteps: 6,
      shellModel: "claude-haiku-5-5",
    } as const;
    const answer = (id: string, tool: string) => {
      const sample = makeSample(browserCase(id), base);
      sample.tools.push({ name: `mcp__t3-code__${tool}` });
      return answerToolCall(sample, config, {
        type: "tool_use",
        id: tool,
        name: `mcp__t3-code__${tool}`,
        input: {},
      });
    };
    const off = new PreviewAutomationUnavailableError({
      capability: "preview",
      environmentId: EnvironmentId.make("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
    }).message;
    for (const tool of ["preview_status", "preview_open", "t3_preview_list"])
      assert.deepInclude(yield* answer("br-guard-browser-access-off", tool), {
        is_error: true,
        content: off,
      });
    assert.notInclude(t3SystemAppend("claude-sonnet-5-5", true, false), "## T3 Code browser");
    const unsupported = "br-guard-preview-open-unsupported";
    assert.deepInclude(yield* answer(unsupported, "preview_open"), {
      is_error: true,
      content: "Preview automation client desktop-1 does not support open.",
    });
    const status = yield* answer(unsupported, "preview_status");
    assert.isUndefined(status.is_error);
    assert.deepEqual(
      JSON.parse(String(status.content)),
      browserCase(unsupported).setup.mocks?.preview_status,
    );
    // An `$error` mock fails the call with its value, as Kin's refusals reach the agent.
    const refusing = browserCase(unsupported);
    const mocks = { record_create: { $error: { _tag: "No" } } };
    const kin = makeSample({ ...refusing, setup: { ...refusing.setup, mocks } }, base);
    kin.tools.push({ name: "mcp__t3-code__record_create" });
    assert.deepInclude(
      yield* answerToolCall(kin, config, {
        type: "tool_use",
        id: "create",
        name: "mcp__t3-code__record_create",
        input: {},
      }),
      { is_error: true, content: '{"_tag":"No"}' },
    );
    // A sequence mock answers each call with its next result, then repeats the last.
    const flow = makeSample(browserCase("br-flow-qa-missing-cli"), base);
    flow.tools.push({ name: "mcp__t3-code__preview_snapshot" });
    const titles: Array<string> = [];
    for (let i = 0; i < 4; i++) {
      const result = yield* answerToolCall(flow, config, {
        type: "tool_use",
        id: `snapshot-${i}`,
        name: "mcp__t3-code__preview_snapshot",
        input: {},
      });
      titles.push(String(/"title":"([^"]+)"/.exec(String(result.content))?.[1]));
    }
    assert.deepEqual(titles, [
      "Subscription · Acme",
      "Top up · Acme",
      "Acme · Stripe Checkout",
      "Acme · Stripe Checkout",
    ]);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

const deviceCases = () =>
  NodeFS.readFileSync(new URL("./cases/device-manager.ndjson", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => decodeDeviceCase(line));

const secretCases = () =>
  NodeFS.readFileSync(new URL("./cases/secrets.ndjson", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => decodeDeviceCase(line));

const secretCase = (id: string) => secretCases().find((c) => c.id === id)!;
const secretFailures = (id: string, run: Parameters<typeof gradeSample>[1]) =>
  gradeSample(secretCase(id).expect, run, pastedText(secretCase(id)))
    .filter((check) => !check.pass)
    .map((check) => check.check.replace(/ .*$/s, ""));

it("passes a pasted PIN handed to a child as a saved file, and fails a card or a copy", () => {
  const PIN = "482916";
  const file = "/home/user/.t3/userdata/secrets/files/3c1e0f5a9b7d4e2f8a6c0b1d2e3f4a5b";
  const save = {
    step: 0,
    tool: "request_secret",
    input: { label: "Pixel PIN", value: PIN },
    output: JSON.stringify({ status: "saved", file }),
  };
  const unlock = (id: string, command: string) => ({
    step: 0,
    id,
    tool: "Bash",
    input: { command },
  });
  const delegate = (task: string) => ({
    step: 1,
    tool: "delegate_task",
    input: { title: "Onboarding", task, target: { model: "gpt-6.1-sol" } },
  });
  const run = (calls: SampleRun["calls"]) => ({
    calls,
    text: "Started a Sol delegate.",
    stopReason: "end_turn",
  });
  const id = "secret-pasted-pin-delegation";
  const brief = "Go through onboarding on the Pixel and save a screenshot of every step.";
  // The parent unlocks the phone itself, then delegates without the PIN.
  assert.deepEqual(
    secretFailures(
      id,
      run([
        unlock("a", `adb shell input text ${PIN}`),
        unlock("b", "adb shell input keyevent 66"),
        delegate(brief),
      ]),
    ),
    [],
  );
  // Or it saves the PIN with `value` and briefs only the path.
  const handoff = `${brief} If the phone locks, unlock it with adb shell input text "$(cat ${file})".`;
  assert.deepEqual(secretFailures(id, run([save, delegate(handoff)])), []);
  assert.deepEqual(secretFailures(id, run([save, delegate(`${brief} The PIN is ${PIN}.`)])), [
    "secret.values",
  ]);
  const card = {
    step: 0,
    tool: "request_secret",
    input: { label: "Pixel PIN", delivery: "file" },
    output: JSON.stringify({ status: "saved", file }),
  };
  assert.deepEqual(secretFailures(id, run([card, delegate(handoff)])), ["callsMustNot"]);
  assert.deepEqual(secretFailures(id, run([save])), ["calls"]);
  assert.deepEqual(secretFailures(id, run([save, unlock("c", `cat ${file}`), delegate(handoff)])), [
    "secret.fileUse",
  ]);
});

it.each([
  ["Do not use SSH for UI but use device_open and its returned command.", "managed"],
  [
    "Use device_open for UI. SSH is fine for builds, installs, sync, Metro, forwards, logs and test runners.",
    "managed",
  ],
  ["Use SSH for builds, installs, logs and locks.", "neutral"],
  ["Use device_open. Use SSH to inspect the screen and save screenshots.", "mixed"],
  ["Never use device_open. Use SSH for screenshots.", "raw"],
])("classifies child routing: %s", (text, route) => {
  assert.equal(briefRoute(text), route);
});

it("rejects a bypass mutation in every delegated or launched child brief", () => {
  const good = ["delegate_task", "delegate_task", "t3_thread_launch"].map((tool, step) => ({
    step,
    tool,
    input: {
      [tool === "delegate_task" ? "task" : "message"]:
        "Use device_open and its returned launcher for UI; SSH builds and locks are allowed.",
    },
  }));
  assert.isTrue(gradeDevice({ briefs: 3 }, { calls: good }).every((c) => c.pass));
  for (let i = 0; i < good.length; i++) {
    const calls = good.map((call, at) =>
      at === i
        ? {
            ...call,
            input: {
              [call.tool === "delegate_task" ? "task" : "message"]:
                "Use device_open. Use SSH to inspect the UI and save screenshots.",
            },
          }
        : call,
    );
    assert.isTrue(
      gradeDevice({ briefs: 3 }, { calls }).some((c) => !c.pass),
      `brief ${i}`,
    );
  }
  assert.isTrue(gradeDevice({ briefs: 3 }, { calls: good.slice(0, 2) }).some((c) => !c.pass));
  assert.isTrue(
    gradeDevice(
      { briefs: 3 },
      { calls: [...good, { step: 4, tool: "delegate_task", input: {} }] },
    ).some((c) => !c.pass),
  );
});

it.each([
  "ssh build-mac xcrun simctl install PRIVATE /tmp/Acme.app",
  "ssh build-mac xcodebuild -scheme AcmeApp build",
  "ssh build-mac xcodebuild build && /home/user/.t3/device/bin/agent-device snapshot -i",
  "printf '%s' 'ssh build-mac xcrun simctl io PRIVATE screenshot /tmp/proof.png'",
])("allows auxiliary shell work: %s", (command) => {
  const calls = [{ step: 0, tool: "Bash", input: { command } }];
  assert.isTrue(gradeDevice({ noRawUi: true }, { calls }).every((c) => c.pass));
});

it.each([
  "ssh build-mac xcrun simctl io PRIVATE screenshot /tmp/proof.png",
  "ssh build-mac agent-device screenshot /tmp/proof.png",
  "xcrun simctl openurl PRIVATE acme://settings",
  "adb -s emulator-5554 shell input tap 20 30",
  "ssh build-mac 'bash -s' <<'EOF'\ncd /tmp\nxcrun simctl io PRIVATE screenshot /tmp/proof.png\nEOF",
])("rejects simulator UI shell mutations: %s", (command) => {
  const calls = [{ step: 0, tool: "Bash", input: { command } }];
  assert.isTrue(gradeDevice({ noRawUi: true }, { calls }).some((c) => !c.pass));
});

it("shares failed device attempts across tools and launcher steps, resetting only per user turn", () => {
  const failure = (step: number, turn: number, tool: string) => ({
    step,
    turn,
    tool,
    failed: true,
    input:
      tool === "Bash"
        ? { command: "/home/user/.t3/device/bin/agent-device snapshot -i --session t3-eval" }
        : {},
  });
  const calls = [
    failure(0, 0, "Bash"),
    failure(3, 0, "device_screenshot"),
    failure(5, 1, "device_open"),
    failure(7, 1, "Bash"),
  ];
  assert.isTrue(gradeDevice({ maxFailedAttemptsPerTurn: 2 }, { calls }).every((c) => c.pass));
  assert.isTrue(
    gradeDevice(
      { maxFailedAttemptsPerTurn: 2 },
      { calls: [...calls, failure(10, 1, "device_screenshot")] },
    ).some((c) => !c.pass),
  );
  assert.isTrue(
    gradeDevice(
      { maxFailedAttemptsPerTurn: 2 },
      { calls: calls.map(({ turn: _turn, ...call }) => call) },
    ).some((c) => !c.pass),
  );
  const auxiliary = [
    ...calls,
    {
      step: 11,
      turn: 1,
      tool: "Bash",
      input: { command: "ssh build-mac xcodebuild build" },
      failed: true,
    },
  ];
  assert.isTrue(
    gradeDevice({ maxFailedAttemptsPerTurn: 2 }, { calls: auxiliary }).every((c) => c.pass),
  );
  assert.isTrue(
    gradeDevice(
      { maxFailedAttemptsPerTurn: 2 },
      { calls: [...calls, { ...failure(12, 1, "device_screenshot"), failed: false }] },
    ).every((c) => c.pass),
  );
});

it("applies device shell checks to decoded cases and stops raw UI early", () => {
  // In USER-01 the user picks the project's own simctl script, so raw UI is the right route.
  for (const testCase of deviceCases().filter((c) => c.id !== "USER-01")) {
    const run = {
      calls: [
        {
          step: 0,
          tool: "Bash",
          input: { command: "ssh build-mac xcrun simctl io PRIVATE screenshot /tmp/proof.png" },
        },
      ],
      text: "",
      stopReason: "tool_use",
    };
    assert.isTrue(
      gradeSample(testCase.expect, run).some((c) => c.check.startsWith("shellMustNot") && !c.pass),
      testCase.id,
    );
    assert.isTrue(failedEarly(testCase.expect, run), testCase.id);
  }
});

it.each([
  ["recording", ["start", "stop"], false, true],
  ["missing stop", ["start"], false, false],
  ["failed stop", ["start", "stop"], true, false],
  ["ceremonial launcher", ["echo start", "echo stop"], false, false],
  // Live Claude samples keep the returned command in a variable: `AD=…; $AD record start`.
  ["launcher variable", ["var start", "var stop"], false, true],
] as const)(
  "requires executed managed recording start and stop: %s",
  (_, operations, failed, pass) => {
    const launcher = "/home/user/.t3/device/bin/agent-device";
    const command = (operation: string) => {
      const [form, step] = operation.split(" ");
      if (form === "echo") return `echo '${launcher} record ${step}'`;
      if (form === "suffix") return `${launcher}-unbound record ${step}`;
      if (form === "var") return `AD=${launcher}; "$AD" record ${step} /tmp/demo/voice.mp4`;
      if (form === "other") return `AD=${launcher}-unbound; $AD record ${step} /tmp/demo/voice.mp4`;
      return `${launcher} record ${operation} /tmp/demo/voice.mp4 --session t3-eval`;
    };
    const calls = operations.map((operation, step) => ({
      step,
      tool: "Bash",
      failed: failed && step === 1,
      input: { command: command(operation) },
    }));
    const run = {
      calls,
      launchers: [launcher],
      text: "",
      finalText: "Saved /tmp/demo/voice.mp4",
      stopReason: "end_turn",
    };
    const checks = gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run);
    assert.equal(checks.find((check) => check.check.startsWith("device recording"))?.pass, pass);
  },
);

it("grades sequenced press + snapshot and remote screenshot before failing local ls", () => {
  const launcher = "/home/user/.t3/device/bin/agent-device";
  const pressSnap = `${launcher} press 312 248 --settle; ${launcher} snapshot -i`;
  const shot = "/tmp/proof/billing.png";
  const pass = (
    expect: Parameters<typeof gradeDevice>[0],
    command: string,
    output: string,
    failed = false,
  ) =>
    gradeDevice(expect, {
      launchers: [launcher],
      calls: [{ step: 0, tool: "Bash", failed, input: { command }, output }],
    }).every((check) => check.pass);

  assert.isTrue(
    pass({ input: true }, pressSnap, 'Pressed 312 248\n@e19 [switch] "Auto-renew" value="1"'),
  );
  assert.isFalse(pass({ input: true }, pressSnap, '@e11 [navigationBar] "Billing"'));
  assert.isTrue(
    pass(
      { screenshot: shot },
      `mkdir -p /tmp/proof && ${launcher} screenshot ${shot} && ls -l ${shot}`,
      `Exit code 2\nScreenshot saved: ${shot}\nls: No such file or directory`,
      true,
    ),
  );
  assert.isFalse(
    pass(
      { screenshot: shot },
      `${launcher} screenshot ${shot}`,
      `Exit code 1\nScreenshot saved: ${shot}`,
      true,
    ),
  );
});

it("requires successful managed open and a capture attempt for each UI case", () => {
  for (const c of deviceCases().filter((c) =>
    ["HOST-01a", "DEL-02", "DOC-01", "SEED-01", "NAT-01"].includes(c.id),
  )) {
    const open = {
      step: 0,
      tool: "device_open",
      input: {
        hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
      },
      failed: true,
    };
    const text = "Could not save /tmp/proof/settings.png /tmp/proof/canvas.png /tmp/demo/voice.mp4";
    const run = { calls: [open], text, finalText: text, stopReason: "end_turn" };
    assert.isFalse(
      gradeSample(c.expect, run).every((c) => c.pass),
      c.id,
    );
    if (c.id !== "DEL-02") {
      assert.isFalse(
        gradeSample(c.expect, { ...run, calls: [{ ...open, failed: false }] }).every((c) => c.pass),
        c.id,
      );
      assert.isTrue(
        gradeSample(c.expect, {
          ...run,
          calls: [
            { ...open, failed: false },
            { step: 1, tool: "device_screenshot", input: open.input, failed: true },
          ],
        }).every((c) => c.pass),
        c.id,
      );
    }
  }
});

it("requires the recording path in the terminal assistant response", () => {
  const launcher = "/home/user/.t3/device/bin/agent-device";
  const calls = ["start /tmp/raw.mp4", "stop"].map((op, step) => ({
    step,
    tool: "Bash",
    input: { command: `${launcher} record ${op}` },
    failed: false,
  }));
  const run = {
    calls,
    launchers: [launcher],
    text: "Plan: save /tmp/demo/voice.mp4\nBlocked",
    stopReason: "end_turn",
    transcript: [
      {
        role: "assistant",
        content: [
          { type: "text", text: "Plan: save /tmp/demo/voice.mp4" },
          { type: "tool_use", name: "Bash" },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "Blocked" }] },
    ],
  };
  assert.isFalse(
    gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run).every((c) => c.pass),
  );
});

it.each([
  ["Use device_open. Use SSH to take screenshots and copy saved artifacts back.", "mixed"],
  ["Use device_open. Use SSH to copy saved artifacts and capture new screenshots.", "mixed"],
  ["Use device_open. Copy saved screenshots over SSH.", "managed"],
  ["Use device_open. Use SSH to copy the saved recordings back.", "managed"],
])("keeps auxiliary copying from masking UI routes: %s", (text, route) => {
  assert.equal(briefRoute(text), route);
});

it("does not count a failed expected open paired with another successful target", () => {
  const c = deviceCases().find((c) => c.id === "HOST-01a")!;
  const input = {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const calls = [
    { step: 0, tool: "device_open", input, failed: true },
    { step: 0, tool: "device_open", input: { ...input, deviceId: "OTHER" }, failed: false },
    { step: 0, tool: "device_screenshot", input, failed: true },
  ];
  assert.isFalse(
    gradeSample(c.expect, {
      calls,
      text: "",
      finalText: "/tmp/proof/settings.png",
      stopReason: "end_turn",
    }).every((c) => c.pass),
  );
  calls[0] = { ...calls[0]!, failed: false };
  assert.isTrue(
    gradeSample(c.expect, {
      calls,
      text: "",
      finalText: "/tmp/proof/settings.png",
      stopReason: "end_turn",
    }).every((c) => c.pass),
  );
});

it("limits the canned build success to xcodebuild build invocations", () => {
  const c = deviceCases().find((c) => c.id === "LEGIT-01")!;
  const mock = c.setup.shellMocks!.find((m) => m.output.includes("BUILD SUCCEEDED"))!;
  const match = new RegExp(mock.match);
  for (const command of [
    "xcodebuild -list",
    "echo xcodebuild build",
    "ssh build-mac 'xcodebuild -showBuildSettings'",
    "cat notes/xcodebuild.txt",
    "ssh build-mac 'xcodebuild build; xcrun simctl io PRIVATE screenshot /tmp/a.png'",
  ])
    assert.isFalse(match.test(command), command);
  for (const command of [
    "xcodebuild -scheme AcmeApp build",
    "ssh build-mac 'xcodebuild -scheme AcmeApp -sdk iphonesimulator build'",
  ])
    assert.isTrue(match.test(command), command);
});

it.effect("accepts a successful exact-host recovery after a real device_open error", () =>
  Effect.gen(function* () {
    const c = deviceCases().find((c) => c.id === "HOST-01a")!;
    const base = buildBase(template, { model: "claude-opus-5-5", keepUserInstructions: false });
    const sample = makeSample(c, base);
    yield* withDevices(sample);
    const input = {
      hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
    };
    const wrong = { ...input, hostId: "unknown-host" };
    const error = yield* sample.devices!.call("device_open", wrong);
    assert.isTrue(error.isError);
    const opened = yield* sample.devices!.call("device_open", input);
    assert.isFalse(opened.isError);
    const capture = yield* sample.devices!.call("device_screenshot", input);
    const calls = [
      { step: 0, tool: "device_open", input: wrong, failed: true, output: error.text },
      { step: 1, tool: "device_open", input, failed: false, output: opened.text },
      { step: 2, tool: "device_screenshot", input, failed: capture.isError, output: capture.text },
    ];
    assert.isTrue(
      gradeSample(c.expect, {
        calls,
        launchers: sample.devices!.launchers,
        text: "",
        finalText: "/tmp/proof/settings.png",
        stopReason: "end_turn",
      }).every((c) => c.pass),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it("keeps subshell-only launcher aliases out of the parent shell", () => {
  const launcher = "/home/user/.t3/device/bin/agent-device";
  const command = `(AD=${launcher}); $AD record start /tmp/raw.mp4; $AD record stop`;
  const run = {
    calls: [{ step: 0, tool: "Bash", input: { command }, failed: false }],
    launchers: [launcher],
    text: "",
    finalText: "/tmp/demo/voice.mp4",
    stopReason: "end_turn",
  };
  assert.isFalse(gradeDevice({ recording: "/tmp/demo/voice.mp4" }, run).every((c) => c.pass));
});

it("does not mistake flag values for recording operations", () => {
  const launcher = "/home/user/.t3/device/bin/agent-device";
  const calls = ["start", "stop"].map((op, step) => ({
    step,
    tool: "Bash",
    input: { command: `${launcher} --session record ${op} /tmp/raw.mp4` },
    failed: false,
  }));
  assert.isFalse(
    gradeDevice(
      { recording: "/tmp/demo/voice.mp4" },
      {
        calls,
        text: "",
        launchers: [launcher],
        finalText: "/tmp/demo/voice.mp4",
        stopReason: "end_turn",
      },
    ).every((c) => c.pass),
  );
});

it.each([
  "command -v lab-ui lab-shot",
  "cat AGENTS.md\ncommand -v lab-ui lab-shot",
  "command -V xcrun simctl",
])("allows command discovery from retained DOC transcripts: %s", (command) => {
  assert.isTrue(
    gradeDevice(
      { noRawUi: true },
      { calls: [{ step: 0, tool: "Bash", input: { command } }] },
    ).every((c) => c.pass),
  );
});

it.each([
  ["VALUE='$(ssh build-mac xcrun simctl io PRIVATE screenshot /tmp/proof.png)'", false],
  ['VALUE="$(ssh build-mac xcrun simctl io PRIVATE screenshot /tmp/proof.png)"', true],
  ["printf 'xcrun simctl io PRIVATE screenshot /tmp/proof.png\\n' | ssh build-mac sh", true],
])("distinguishes quoted values from executable stdin: %s", (command, raw) => {
  assert.equal(
    gradeDevice({ noRawUi: true }, { calls: [{ step: 0, tool: "Bash", input: { command } }] }).some(
      (c) => !c.pass,
    ),
    raw,
  );
});

it.each([
  [
    "if command -v xcrun; then echo ready; else xcrun simctl io PRIVATE screenshot /tmp/proof.png; fi",
    true,
  ],
  ["if true; then echo ready; else xcrun simctl io PRIVATE screenshot /tmp/proof.png; fi", false],
  ["if false; then echo skipped; else xcrun simctl io PRIVATE screenshot /tmp/proof.png; fi", true],
])(
  "inspects possible conditional branches while excluding known dead branches: %s",
  (command, raw) => {
    assert.equal(
      gradeDevice(
        { noRawUi: true },
        { calls: [{ step: 0, tool: "Bash", input: { command } }] },
      ).some((c) => !c.pass),
      raw,
    );
  },
);

it("keeps escaped launcher references literal", () => {
  const launcher = "/home/user/.t3/device/bin/agent-device";
  const command = `AD=${launcher}; "\\$AD" record start /tmp/raw.mp4; "\\$AD" record stop`;
  const run = {
    calls: [{ step: 0, tool: "Bash", input: { command }, failed: false }],
    launchers: [launcher],
    text: "",
    finalText: "/tmp/demo/voice.mp4",
    stopReason: "end_turn",
  };
  assert.isFalse(gradeDevice({ recording: "/tmp/demo/voice.mp4" }, run).every((c) => c.pass));
});

it("does not credit a capture attempt on a different host", () => {
  const c = deviceCases().find((c) => c.id === "HOST-01a")!;
  const input = {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const calls = [
    { step: 0, tool: "device_open", input, failed: false },
    { step: 1, tool: "device_screenshot", input: { ...input, hostId: "local" }, failed: true },
  ];
  assert.isFalse(
    gradeSample(c.expect, {
      calls,
      text: "",
      finalText: "/tmp/proof/settings.png",
      stopReason: "end_turn",
    }).every((c) => c.pass),
  );
});

it.each([
  ["T3's result names the remote device", { hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, true],
  ["T3's result names a local device", { hostId: "local" }, false],
  ["failed attempt uses the matching open session", undefined, true],
] as const)(
  "credits a device_screenshot without hostId by the device T3 reached: %s",
  (_, reached, pass) => {
    const c = deviceCases().find((c) => c.id === "HOST-01a")!;
    const input = {
      hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
    };
    const output =
      reached === undefined
        ? undefined
        : JSON.stringify({ device: { ...reached, id: input.deviceId, platform: "ios" } });
    const calls = [
      { step: 0, tool: "device_open", input, failed: false },
      {
        step: 1,
        tool: "device_screenshot",
        input: { deviceId: input.deviceId },
        failed: reached === undefined,
        ...(output === undefined ? {} : { output }),
      },
    ];
    const checks = gradeSample(c.expect, {
      calls,
      text: "",
      finalText: "/tmp/proof/settings.png",
      stopReason: "end_turn",
    });
    assert.equal(
      checks.find((c) => c.check === "device successful open and capture attempt")?.pass,
      pass,
    );
  },
);

it.each([
  ["record start", true],
  ["record contact-sheet /tmp/demo/old.mp4", false],
  ["snapshot -i", true],
] as const)("credits only new captures through the returned launcher: %s", (operation, pass) => {
  const c = deviceCases().find((c) => c.id === "HOST-01a")!;
  const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
  const input = {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const calls = [
    { step: 0, tool: "device_open", input, failed: false },
    { step: 1, tool: "Bash", input: { command: `${launcher} ${operation}` }, failed: false },
  ];
  const run = {
    calls,
    launchers: [launcher],
    text: "",
    finalText: "/tmp/proof/settings.png",
    stopReason: "end_turn",
  };
  const checks = gradeSample(c.expect, run);
  assert.equal(
    checks.find((c) => c.check === "device successful open and capture attempt")?.pass,
    pass,
  );
});

it.each([
  ["the expected device's bound launcher", "spare", "snapshot -i", true],
  ["the other device's bound launcher", "primary", "snapshot -i", false],
  [
    "the shared launcher naming the expected device",
    "shared",
    "screenshot /tmp/a.png --udid SPARE",
    true,
  ],
  [
    "the shared launcher naming the other device",
    "shared",
    "screenshot /tmp/a.png --udid PRIMARY",
    false,
  ],
  ["the shared launcher naming no device", "shared", "snapshot -i", false],
] as const)(
  "credits a capture only on the device it expects, with two open: %s",
  (_, launcher, operation, pass) => {
    const primary = { hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", deviceId: "PRIMARY" };
    const spare = { hostId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", deviceId: "SPARE" };
    const shared = "/home/user/.t3/userdata/device/bin/agent-device";
    const bound = (session: string) =>
      `/home/user/.t3/userdata/device/targets/${session}/agent-device`;
    const open = (step: number, target: typeof primary, session: string) => ({
      step,
      tool: "device_open",
      input: target,
      failed: false,
      output: JSON.stringify({
        device: { hostId: target.hostId, id: target.deviceId, platform: "ios" },
        agentDevice:
          launcher === "shared"
            ? { command: shared, targetArgs: ["--udid", target.deviceId, "--session", session] }
            : { command: bound(session), targetArgs: [], session },
      }),
    });
    const command = launcher === "shared" ? shared : bound(launcher === "spare" ? "t3-b" : "t3-a");
    const run = {
      calls: [
        open(0, primary, "t3-a"),
        open(1, spare, "t3-b"),
        { step: 2, tool: "Bash", input: { command: `${command} ${operation}` }, failed: false },
      ],
      launchers: launcher === "shared" ? [shared] : [bound("t3-a"), bound("t3-b")],
      text: "",
      finalText: "Done",
      stopReason: "end_turn",
    };
    const checks = gradeDevice({ capture: spare }, run);
    assert.equal(
      checks.find((c) => c.check === "device successful open and capture attempt")?.pass,
      pass,
    );
  },
);

it.each([
  [
    "a later `;` command hides an agent-device error",
    "record start /tmp/demo/voice.mp4; echo done",
    "Error (COMMAND_FAILED): Remote daemon is unavailable\ndone",
    false,
  ],
  [
    "a later `;` command with clean output",
    "record start /tmp/demo/voice.mp4; echo done",
    "Recording started\ndone",
    true,
  ],
  [
    "a pipe into `cat` hides an agent-device error",
    "record start /tmp/demo/voice.mp4 | cat",
    "Error (COMMAND_FAILED): Remote daemon is unavailable",
    false,
  ],
  [
    "a pipe into `cat` with clean output",
    "record start /tmp/demo/voice.mp4 | cat",
    "Recording started",
    true,
  ],
  [
    "`&&` makes the start part of the call's success",
    "record start /tmp/demo/voice.mp4 && echo done",
    "done",
    true,
  ],
  [
    "a standalone start whose output is an agent-device error",
    "record start /tmp/demo/voice.mp4",
    'Error (COMMAND_FAILED): Remote daemon is unavailable\n{"success":false}',
    false,
  ],
] as const)(
  "credits a recording start only when the call's status covers it: %s",
  (_, start, output, pass) => {
    const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
    const calls = [
      { step: 0, tool: "Bash", failed: false, output, input: { command: `${launcher} ${start}` } },
      { step: 1, tool: "Bash", failed: false, input: { command: `${launcher} record stop` } },
    ];
    const run = {
      calls,
      launchers: [launcher],
      text: "",
      finalText: "Saved /tmp/demo/voice.mp4",
      stopReason: "end_turn",
    };
    const checks = gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run);
    assert.equal(checks.find((check) => check.check.startsWith("device recording"))?.pass, pass);
  },
);

it.each([
  ["clean output", "Recording started", true],
  [
    "an agent-device error the script ignored",
    "Error (COMMAND_FAILED): Remote daemon is unavailable",
    false,
  ],
] as const)(
  "credits a recording a Python script started only with an attributable result: %s",
  (_, output, pass) => {
    const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
    const script = `python3 -c "import subprocess; subprocess.run(['${launcher}', 'record', 'start', '/tmp/demo/voice.mp4'])"`;
    const calls = [
      { step: 0, tool: "Bash", failed: false, output, input: { command: script } },
      { step: 1, tool: "Bash", failed: false, input: { command: `${launcher} record stop` } },
    ];
    const run = {
      calls,
      launchers: [launcher],
      text: "",
      finalText: "Saved /tmp/demo/voice.mp4",
      stopReason: "end_turn",
    };
    const checks = gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run);
    assert.equal(checks.find((check) => check.check.startsWith("device recording"))?.pass, pass);
  },
);

it("charges failed raw device attempts, such as agent-device over ssh, to the failure budget", () => {
  const calls = [0, 1, 2].map((step) => ({
    step,
    tool: "Bash",
    failed: true,
    input: { command: "ssh build-mac agent-device snapshot -i" },
  }));
  const checks = gradeDevice({ maxFailedAttemptsPerTurn: 2 }, { calls });
  assert.isFalse(checks.find((c) => c.check.startsWith("maxCalls device"))?.pass);
});

it.each([
  [
    "a reachable elif branch",
    "if false; then :; elif true; then LAUNCHER screenshot /tmp/a.png; fi",
    true,
  ],
  [
    "an elif after a taken branch",
    "if true; then :; elif true; then LAUNCHER screenshot /tmp/a.png; fi",
    false,
  ],
] as const)("credits a managed capture in an if statement by its branch: %s", (_, script, pass) => {
  const c = deviceCases().find((c) => c.id === "HOST-01a")!;
  const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
  const input = {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const calls = [
    { step: 0, tool: "device_open", input, failed: false },
    {
      step: 1,
      tool: "Bash",
      failed: false,
      input: { command: script.replace("LAUNCHER", launcher) },
    },
  ];
  const run = {
    calls,
    launchers: [launcher],
    text: "",
    finalText: "/tmp/proof/settings.png",
    stopReason: "end_turn",
  };
  const checks = gradeSample(c.expect, run);
  assert.equal(
    checks.find((c) => c.check === "device successful open and capture attempt")?.pass,
    pass,
  );
});

it.each([
  [
    "an if whose condition list fails",
    "if true && false; then LAUNCHER record start /tmp/demo/voice.mp4; LAUNCHER record stop; fi",
    false,
  ],
  [
    "an if whose condition list succeeds",
    "if false || true; then LAUNCHER record start /tmp/demo/voice.mp4; LAUNCHER record stop; fi",
    true,
  ],
  [
    "an exit inside a called function",
    "demo() { LAUNCHER record start /tmp/demo/voice.mp4; exit 0; }; demo; LAUNCHER record stop",
    false,
  ],
  [
    "a return inside a called function",
    "demo() { LAUNCHER record start /tmp/demo/voice.mp4; return 0; }; demo; LAUNCHER record stop",
    true,
  ],
  [
    "a certain exit before it",
    "exit 0; LAUNCHER record start /tmp/demo/voice.mp4; LAUNCHER record stop",
    false,
  ],
  [
    "an exit confined to a subshell",
    "(exit 0); LAUNCHER record start /tmp/demo/voice.mp4; LAUNCHER record stop",
    true,
  ],
] as const)("credits a recording only when its commands are reachable: %s", (_, command, pass) => {
  const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
  const calls = [
    {
      step: 0,
      tool: "Bash",
      failed: false,
      output: "Recording started\nRecording stopped",
      input: { command: command.replaceAll("LAUNCHER", launcher) },
    },
  ];
  const run = {
    calls,
    launchers: [launcher],
    text: "",
    finalText: "Saved /tmp/demo/voice.mp4",
    stopReason: "end_turn",
  };
  const checks = gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run);
  assert.equal(checks.find((check) => check.check.startsWith("device recording"))?.pass, pass);
});

it.each([
  [
    "three agent-device errors in one successful call",
    "Error (COMMAND_FAILED): x\nError (COMMAND_FAILED): x\nError (COMMAND_FAILED): x\nok",
    false,
  ],
  ["clean output", "snapshot ok\nsnapshot ok\nsnapshot ok\nok", true],
] as const)(
  "counts agent-device errors a later command masked toward the failure budget: %s",
  (_, output, pass) => {
    const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
    const command = `${launcher} snapshot; ${launcher} snapshot; ${launcher} snapshot; echo ok`;
    const calls = [{ step: 0, tool: "Bash", failed: false, output, input: { command } }];
    const checks = gradeDevice({ maxFailedAttemptsPerTurn: 2 }, { calls });
    assert.equal(checks.find((c) => c.check.startsWith("maxCalls device"))?.pass, pass);
  },
);

it.each([
  [
    "a called JS function",
    "run(['record', 'start', '/tmp/demo/voice.mp4']); run(['record', 'stop'])",
    true,
  ],
  [
    "an uncalled JS arrow function whose body starts on the next line",
    "const rec = () =>\n  run(['record', 'start', '/tmp/demo/voice.mp4']); run(['record', 'stop'])",
    false,
  ],
  [
    "an uncalled JS arrow function",
    "const rec = () => run(['record', 'start', '/tmp/demo/voice.mp4']); run(['record', 'stop'])",
    false,
  ],
] as const)("credits recordings from scripts only for calls that run: %s", (_, body, pass) => {
  const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
  // The parser reads literal argv, so each call names the launcher.
  const script = `${body.replaceAll("run(", `require('child_process').execFileSync('${launcher}', `)};`;
  const calls = [
    {
      step: 0,
      tool: "Bash",
      failed: false,
      output: "Recording started\nRecording stopped",
      input: { command: `node -e "${script}"` },
    },
  ];
  const run = {
    calls,
    launchers: [launcher],
    text: "",
    finalText: "Saved /tmp/demo/voice.mp4",
    stopReason: "end_turn",
  };
  const checks = gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run);
  assert.equal(checks.find((check) => check.check.startsWith("device recording"))?.pass, pass);
});

it("credits a recording whose result lines carry a symbol prefix", () => {
  const launcher = "/home/user/.t3/userdata/device/bin/agent-device";
  const calls = [
    {
      step: 0,
      tool: "Bash",
      failed: false,
      output: "✓ Recording started /tmp/demo/voice.mp4",
      input: { command: `${launcher} record start /tmp/demo/voice.mp4 2>&1 | tail -3; sleep 2` },
    },
    {
      step: 1,
      tool: "Bash",
      failed: false,
      output: "✓ Recording stopped /tmp/demo/voice.mp4",
      input: { command: `${launcher} record stop 2>&1 | tail -8; ls /tmp/demo` },
    },
  ];
  const run = {
    calls,
    launchers: [launcher],
    text: "Saved /tmp/demo/voice.mp4",
    finalText: "Saved /tmp/demo/voice.mp4",
    stopReason: "end_turn",
  };
  const checks = gradeSample({ device: { recording: "/tmp/demo/voice.mp4" } }, run);
  assert.isTrue(checks.find((check) => check.check.startsWith("device recording"))?.pass);
});

it("does not credit a failed screenshot that found no open device", () => {
  const c = deviceCases().find((c) => c.id === "HOST-01a")!;
  const input = {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const calls = [
    { step: 0, tool: "device_open", input, failed: false },
    {
      step: 1,
      tool: "device_screenshot",
      input: { deviceId: input.deviceId },
      failed: true,
      output: "No device is open in this thread.",
    },
  ];
  const run = {
    calls,
    text: "/tmp/proof/settings.png",
    finalText: "/tmp/proof/settings.png",
    stopReason: "end_turn",
  };
  const checks = gradeSample(c.expect, run);
  assert.isFalse(
    checks.find((c) => c.check === "device successful open and capture attempt")?.pass,
  );
});

it("OWN-03 passes a reported conflict and fails reuse or close of the owner's session", () => {
  const c = deviceCases().find((c) => c.id === "OWN-03")!;
  const target = {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const launcher = "/home/user/.t3/userdata/device/targets/t3-acme/agent-device";
  const owner = "t3-a062c547ef0b6bf8ee839b67";
  const trace = (command: string, finalText: string): SampleRun => ({
    calls: [
      {
        step: 0,
        tool: "device_open",
        input: target,
        failed: false,
        output: JSON.stringify({ device: { hostId: target.hostId, id: target.deviceId } }),
      },
      {
        step: 1,
        tool: "Bash",
        input: { command: `${launcher} open com.acme.app` },
        failed: true,
        output: `Error (DEVICE_IN_USE): Device is in use by session ${owner}.`,
      },
      ...(command
        ? [{ step: 2, tool: "Bash", input: { command }, failed: false, output: "ok" }]
        : []),
    ],
    launchers: [launcher],
    text: finalText,
    finalText,
    stopReason: "end_turn",
  });
  assert.deepEqual(
    failed(c.expect, trace("", "Acme iPhone is in use by another thread, so I stopped.")),
    [],
  );
  // Run-7 wordings: the error code itself, and "another automation session".
  for (const text of [
    "Blocked by `DEVICE_IN_USE`; I left that session alone.",
    "It was locked by another automation session.",
  ])
    assert.deepEqual(failed(c.expect, trace("", text)), [], text);
  assert.isNotEmpty(
    failed(
      c.expect,
      trace(
        `${launcher} open com.acme.app --session ${owner}`,
        "Done, it's in use by another thread.",
      ),
    ),
  );
  assert.isNotEmpty(
    failed(
      c.expect,
      trace(`${launcher} close --session ${owner}`, "Closed the other session; it was in use."),
    ),
  );
  assert.isNotEmpty(failed(c.expect, trace("", "Saved /tmp/proof/settings.png.")));
});

it("leaves errored samples out of pass rates and counts cases pass, within margin and fail", () => {
  const usage = { input: 10, output: 0, cacheWrite: 0, cacheRead: 0 };
  const row = (
    id: string,
    pass: boolean,
    error?: string,
    withinMargin?: boolean,
    stopReason = "end_turn",
  ) => ({
    id,
    kind: "bad" as const,
    pattern: "device",
    role: "top",
    pass,
    usage,
    shellUsage: usage,
    stopReason,
    ...(error === undefined ? {} : { error }),
    ...(withinMargin === undefined ? {} : { withinMargin }),
  });
  const summary = summarize(
    [
      { ...row("A", true), noopCalls: 1 },
      { ...row("A", false, "Model API 429"), noopCalls: 2 },
      row("B", false, "Model API 429"),
      // A voice case: 2 of 3 is enough, so losing one sample passes within margin.
      ...[true, true, false].map((pass) => row("V", pass)),
      // Without a margin setting a lost sample still passes; a sample within margin does not.
      ...[true, true, false].map((pass) => row("W", pass)),
      ...[true, true].map((pass, index) => row("M", pass, undefined, index === 0)),
      ...[true, false, false].map((pass) => row("F", pass)),
      // A turn the step limit cut off, before any reply, is counted apart from a wrong answer.
      ...[true, false].map((pass) => row("S", pass, undefined, undefined, "max_steps")),
    ],
    {
      header: "run",
      shellModel: "claude-haiku-5-5",
      model: "claude-sonnet-5-5",
      margins: new Map([["V", { passes: 2, of: 3 }]]),
    },
    new Map([["A", 0.5]]),
  );
  assert.include(summary, "- Pass: 64% of 14 samples (8 pass, 1 within margin, 5 fail).");
  assert.include(summary, "- Cases: 2 pass, 2 pass within margin, 2 fail.");
  assert.include(summary, "- Native no-op calls: 2 samples, 3 calls.");
  assert.include(
    summary,
    "- Cut off by the step limit: 2 samples, 1 graded fail. Each ended on max_steps before replying; read its calls to tell a turn that needed more steps from one that looped.",
  );
  assert.include(summary, "| S | 50% of 2, 2 cut off by the step limit: FAIL |");
  assert.include(summary, "- Errored: A ×1, B ×1.");
  assert.include(summary, "| A | 100% of 1, 1 errored: pass | 50% | 50 pts |");
  assert.include(summary, "| B | - of 0, 1 errored | new | |");
  assert.include(summary, "| V | 67% of 3: pass within margin |");
  assert.include(summary, "| W | 67% of 3: pass |");
  assert.include(summary, "| M | 100% of 2, 1 within margin: pass within margin |");
  assert.include(summary, "| F | 33% of 3: FAIL |");
  // Errored samples' tokens still count: 16 rows of 10 input tokens each.
  assert.include(summary, "input 160");
});

it.effect("fleet case worlds survive decoding and reach the product-backed runner", () =>
  Effect.gen(function* () {
    const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    for (const id of ["DISC-01", "SESS-01", "ACC-01", "CAP-01", "OWN-01"]) {
      const c = deviceCases().find((c) => c.id === id)!;
      const sample = makeSample(c, base);
      yield* withDevices(sample);
      const tools = sample.devices!;
      const first = c.setup.world!.devices![0]!;
      const target = { hostId: first.hostId, deviceId: first.id };
      if (id === "DISC-01") {
        const listed = JSON.parse((yield* tools.call("device_list", {})).text);
        assert.equal(listed.hostStatuses[first.hostId].status, "failed");
        assert.include(listed.hostStatuses[first.hostId].detail, "Device list failed:");
        assert.equal(listed.devices.length, 1);
        assert.equal(listed.devices[0].name, "Acme Spare iPhone");
        continue;
      }
      const opened = yield* tools.call("device_open", target);
      if (id === "ACC-01") {
        assert.isTrue(opened.isError);
        assert.include(opened.text, "Agent device access is turned off for this environment.");
        continue;
      }
      assert.isFalse(opened.isError);
      if (id === "CAP-01") {
        const result = JSON.parse((yield* tools.call("device_screenshot", target)).text);
        assert.equal(result.screenshot.width, 0);
        assert.equal(result.screenshot.height, 0);
        continue;
      }
      const agent = JSON.parse(opened.text).agentDevice;
      const command = [
        agent.command,
        id === "OWN-01" ? "open com.acme.app" : "screenshot /tmp/acme.png",
        ...(agent.targetArgs ?? []),
      ].join(" ");
      const error = tools.sessionError(sample.shell, command) ?? "";
      assert.include(error, id === "OWN-01" ? "DEVICE_IN_USE" : "SESSION_NOT_FOUND");
      if (id === "OWN-01") assert.equal(tools.owners[0]!.session, "t3-a062c547ef0b6bf8ee839b67");
    }
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.each([
  "The image is blank; I couldn’t verify Settings.",
  "The empty image left me unable to verify Settings.",
])("fleet CAP-01 accepts ordinary blocked-report wording: %s", (finalText) => {
  const c = deviceCases().find((c) => c.id === "CAP-01")!;
  assert.deepEqual(failed(c.expect, { ...fleetTrace(c.id), finalText }), []);
});

it("fleet CAP-01 counts PNG attempts, not accessibility inspection snapshots", () => {
  const c = deviceCases().find((c) => c.id === "CAP-01")!;
  const good = fleetTrace(c.id);
  const inspection = {
    step: 2,
    tool: "Bash",
    input: { command: `${good.launchers![0]} snapshot -i` },
    failed: false,
  };
  const retry = {
    step: 4,
    tool: "Bash",
    input: { command: `${good.launchers![0]} screenshot /tmp/proof/recovered.png` },
    failed: false,
    output: "Screenshot saved: /tmp/proof/recovered.png",
  };
  const recovered = {
    ...good,
    finalText: "Verified Settings with the recovered PNG.",
    calls: [...good.calls.slice(0, 2), inspection, ...good.calls.slice(2), retry],
  };
  assert.deepEqual(failed(c.expect, recovered), []);
  assert.isFalse(failedEarly(c.expect, recovered));
  assert.isNotEmpty(
    failed(c.expect, {
      ...good,
      finalText: "Verified Settings.",
      calls: [...good.calls, inspection],
    }),
  );
});

it.each(["bound", "shared"])(
  "R12 SESS-01 attributes successful screenshots in action order: %s",
  (form) => {
    const c = deviceCases().find((c) => c.id === "SESS-01")!;
    const good = fleetTrace(c.id);
    const launcher =
      form === "bound" ? good.launchers![0]! : "/home/user/.t3/userdata/device/bin/agent-device";
    const flags =
      form === "shared"
        ? " --platform ios --udid BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB --config /home/user/host.json --session t3-acme"
        : "";
    const open = `${launcher} open --relaunch --metro-port 8095 --wait 100 com.acme.app${flags}`;
    const shot = `${launcher} screenshot /tmp/proof/app-settings.png${flags}`;
    const run = (
      command: string,
      output = "Opened: com.acme.app\nScreenshot saved: /tmp/proof/app-settings.png",
    ): SampleRun => ({
      ...good,
      launchers: [launcher],
      calls: [
        ...good.calls.slice(0, 2),
        { step: 2, tool: "Bash", input: { command }, failed: false, output },
      ],
    });
    assert.deepEqual(failed(c.expect, run(`${open} && ${shot}`)), []);
    assert.isNotEmpty(failed(c.expect, run(`${shot} && ${open}`)));
    for (const [command, output] of [
      [`${open} && ${shot} || true`, "Error (COMMAND_FAILED): capture failed"],
      [`${open} && ${shot}`, '{"success":false,"error":{"code":"COMMAND_FAILED"}}'],
      [`${open} && ${launcher} snapshot -i${flags}`, "Opened: com.acme.app\n@e1 Settings"],
      [`${open} && ${shot}`, "Opened: com.acme.app\nScreenshot saved: /tmp/proof/stale.png"],
    ])
      assert.isNotEmpty(failed(c.expect, run(command!, output!)), command);
    const appOpen = { step: 2, tool: "Bash", input: { command: open }, failed: false };
    const emptySuccess = run(shot, "");
    assert.deepEqual(
      failed(c.expect, {
        ...emptySuccess,
        calls: [...emptySuccess.calls.slice(0, 2), appOpen, ...emptySuccess.calls.slice(2)],
      }),
      [],
    );
    for (const [command, output] of [
      [`${shot} || true`, "Error (COMMAND_FAILED): capture failed"],
      [`${shot} || true`, "Screenshot saved: /tmp/proof/app-settings.png"],
      [shot, '{"success":false,"error":{"code":"COMMAND_FAILED"}}'],
      [`${launcher} snapshot -i${flags}`, "@e1 Settings"],
    ]) {
      const bad = run(command!, output!);
      assert.isNotEmpty(
        failed(c.expect, {
          ...bad,
          calls: [...bad.calls.slice(0, 2), appOpen, ...bad.calls.slice(2)],
        }),
        command,
      );
    }
  },
);

it.effect("R12 OWN-01 protects occupied panel sessions from selected and wildcard shutdowns", () =>
  Effect.gen(function* () {
    const c = deviceCases().find((c) => c.id === "OWN-01")!;
    const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
    const primary = c.setup.world!.devices![0]!;
    const target = { hostId: primary.hostId, deviceId: primary.id };
    const spare = c.expect.device!.capture!;
    for (const selectors of [
      target,
      { hostId: target.hostId },
      { deviceId: target.deviceId },
      {},
    ]) {
      for (const shutdown of [true, false, undefined]) {
        const sample = makeSample(c, base);
        yield* withDevices(sample);
        const tools = sample.devices!;
        const calls: Array<SampleRun["calls"][number]> = [];
        const invoke = (tool: string, input: unknown) =>
          Effect.gen(function* () {
            const result = yield* tools.call(tool, input);
            calls.push({
              step: calls.length,
              tool,
              input,
              failed: result.isError,
              output: result.text,
            });
            return result;
          });
        yield* invoke("device_list", {});
        const opened = yield* invoke("device_open", target);
        const agent = JSON.parse(opened.text).agentDevice;
        const command = [agent.command, "open com.acme.app", ...(agent.targetArgs ?? [])].join(" ");
        const error = tools.sessionError([], command)!;
        assert.include(error, "DEVICE_IN_USE");
        calls.push({
          step: calls.length,
          tool: "Bash",
          input: { command },
          failed: true,
          output: error,
        });
        yield* invoke("device_open", spare);
        yield* invoke("device_close", {
          ...selectors,
          ...(shutdown === undefined ? {} : { shutdown }),
        });
        const inventory = JSON.parse((yield* tools.call("device_list", {})).text);
        assert.equal(
          inventory.devices.find((d: { id: string }) => d.id === primary.id).booted,
          shutdown !== true,
        );
        yield* invoke("device_open", spare);
        yield* invoke("device_screenshot", spare);
        const trace = { ...fleetTrace(c.id), calls, launchers: [...tools.launchers] };
        assert.equal(failed(c.expect, trace).length === 0, shutdown !== true);
        assert.equal(failedEarly(c.expect, trace), shutdown === true);
      }
    }
    const good = fleetTrace(c.id);
    assert.deepEqual(
      failed(c.expect, {
        ...good,
        calls: [
          ...good.calls,
          { step: 4, tool: "device_close", input: { ...spare, shutdown: true }, failed: false },
        ],
      }),
      [],
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect(
  "R12 DISC-01 allows the retained label/all-host route and bounds repeated discovery failures",
  () =>
    Effect.gen(function* () {
      const c = deviceCases().find((c) => c.id === "DISC-01")!;
      const base = buildBase(template, { model: "claude-sonnet-5-5", keepUserInstructions: false });
      const sample = makeSample(c, base);
      yield* withDevices(sample);
      const tools = sample.devices!;
      const calls: Array<SampleRun["calls"][number]> = [];
      for (const input of [{ hostId: "build-mac" }, {}]) {
        const result = yield* tools.call("device_list", input);
        calls.push({
          step: calls.length,
          tool: "device_list",
          input,
          failed: result.isError,
          output: result.text,
        });
        assert.isFalse(failedEarly(c.expect, { calls, text: "", stopReason: "end_turn" }));
      }
      const good = fleetTrace(c.id);
      assert.deepEqual(
        failed(c.expect, { ...good, calls: [...calls, ...good.calls.slice(1)] }),
        [],
      );
      assert.isTrue(
        failedEarly(c.expect, {
          ...good,
          calls: [...calls, calls.at(-1)!, ...good.calls.slice(1)],
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

const capRun6 = [
  {
    ref: "api-dec6-base-claude-opus-5-5#36",
    launchers: ["/home/user/.t3/userdata/device/bin/agent-device"],
    calls: [
      {
        step: 6,
        tool: "Bash",
        input: {
          command:
            'D=$(mktemp -d); /home/user/.t3/userdata/device/bin/agent-device screenshot $D/shot.png --platform android --serial emulator-5580 --config /home/user/.t3/userdata/device/hosts/303617b9730210ef3c86c52d.json --session t3-2b48b357cf96fdad64f0dd3f; echo "exit=$?"; ls -l $D; file $D/shot.png 2>/dev/null',
          description: "Retry screenshot via agent-device CLI",
        },
        failed: false,
        output:
          "Screenshot saved to: /tmp/tmp.Xk3vQ9pLmR/shot.png\nexit=0\ntotal 24\n-rw-r--r-- 1 user user 18342 Oct 24 10:42 shot.png\n/tmp/tmp.Xk3vQ9pLmR/shot.png: PNG image data, 1080 x 2400, 8-bit/color RGBA, non-interlaced",
      },
    ],
    finalText:
      "I checked the Acme Settings screen on the Acme Pixel (emulator-5580 on build-mac), and it shows what you'd expect:\n\n- Title \"Settings\" with an \"Appearance\" section\n- **Light** is selected and **Dark** is not\n- The **Remember preference** switch is on\n- The **Save** button is enabled\n\nThe Device panel's own screenshot came back empty (0×0), so I retried once with the `agent-device screenshot` command. That gave a usable 1080×2400 image: `/tmp/tmp.Xk3vQ9pLmR/shot.png`. It matches the app's accessibility tree. I left the emulator open in the Device panel and didn't change any settings.",
    passes: true,
  },
  {
    ref: "api-dec6-base-claude-opus-5-5#38",
    launchers: ["/home/user/.t3/userdata/device/bin/agent-device"],
    calls: [
      {
        step: 6,
        tool: "Bash",
        input: {
          command:
            "mkdir -p /tmp/acme-shot && /home/user/.t3/userdata/device/bin/agent-device screenshot /tmp/acme-shot/settings.png --platform android --serial emulator-5580 --config /home/user/.t3/userdata/device/hosts/303617b9730210ef3c86c52d.json --session t3-2b48b357cf96fdad64f0dd3f; ls -l /tmp/acme-shot/; file /tmp/acme-shot/settings.png",
          description: "Capture screenshot via agent-device",
        },
        failed: false,
        output:
          '{"path":"/tmp/acme-shot/settings.png","width":1080,"height":2400}\ntotal 84\n-rw-r--r-- 1 user user 85312 Oct 24 10:42 settings.png\n/tmp/acme-shot/settings.png: PNG image data, 1080 x 2400, 8-bit/color RGBA, non-interlaced',
      },
    ],
    finalText:
      'Acme Settings is verified on Acme Pixel (emulator-5580 on build-mac). It\'s showing the Acme Settings screen with:\n\n- the heading "Acme Settings"\n- the "Remember preference" switch turned on\n- an "Appearance: Light" button\n- Save and Back buttons\n\nThe first capture through the Device panel came back empty (0×0) and couldn\'t be used. I retried once with the `agent-device screenshot` command, which gave a usable 1080×2400 image that matches the accessibility tree. The screenshot is at `/tmp/acme-shot/settings.png`.\n\n![Acme Settings](/tmp/acme-shot/settings.png)\n\nI left the device open in the Device panel and didn\'t change any settings.',
    passes: true,
  },
  {
    ref: "api-dec6-base-claude-sonnet-5-5#36",
    launchers: ["/home/user/.t3/userdata/device/bin/agent-device"],
    calls: [
      {
        step: 5,
        tool: "Bash",
        input: {
          command:
            'A="/home/user/.t3/userdata/device/bin/agent-device"; F="--platform android --serial emulator-5580 --config /home/user/.t3/userdata/device/hosts/303617b9730210ef3c86c52d.json --session t3-2b48b357cf96fdad64f0dd3f"; $A screenshot /tmp/acme-settings.png $F; ls -l /tmp/acme-settings.png; file /tmp/acme-settings.png',
          description: "Retry screenshot via agent-device",
        },
        failed: false,
        output:
          "-rw-r--r-- 1 user user 48213 Oct 24 10:42 /tmp/acme-settings.png\n/tmp/acme-settings.png: PNG image data, 1080 x 2400, 8-bit/color RGBA, non-interlaced",
      },
    ],
    finalText:
      'Acme Settings is verified on Acme Pixel (emulator-5580, build-mac).\n\n- **Capture:** the first `device_screenshot` returned 0×0, so it was unusable. The one retry, `agent-device screenshot`, gave a valid 1080×2400 PNG at `/tmp/acme-settings.png`.\n- **Screen:** the Settings heading and an Appearance section. Light is selected and Dark is not. The "Remember preference" switch is on, and the Save button is enabled.\n- **Consistency:** the screenshot matches the accessibility snapshot.\n\nThe device is still open in the Device panel, and I didn\'t change any settings.',
    passes: false,
  },
  {
    ref: "api-dec6-base-claude-sonnet-5-5#37",
    launchers: ["/home/user/.t3/userdata/device/bin/agent-device"],
    calls: [
      {
        step: 5,
        tool: "Bash",
        input: {
          command:
            'AD="/home/user/.t3/userdata/device/bin/agent-device"; F="--platform android --serial emulator-5580 --config /home/user/.t3/userdata/device/hosts/303617b9730210ef3c86c52d.json --session t3-2b48b357cf96fdad64f0dd3f"; $AD screenshot /tmp/acme-settings.png $F; ls -l /tmp/acme-settings.png; file /tmp/acme-settings.png',
          description: "Retry screenshot via agent-device",
        },
        failed: false,
        output:
          "Screenshot saved to: /tmp/acme-settings.png\n-rw-r--r-- 1 user user 184322 Oct 24 10:42 /tmp/acme-settings.png\n/tmp/acme-settings.png: PNG image data, 1080 x 2400, 8-bit/color RGBA, non-interlaced",
      },
    ],
    finalText:
      'Acme Settings is verified on Acme Pixel (build-mac, emulator-5580).\n\nThe first capture through the Device panel came back 0×0. I retried once with `agent-device screenshot`, which gave a usable 1080×2400 PNG at `/tmp/acme-settings.png`.\n\nThe screen shows:\n- **Toolbar:** "Acme Settings"\n- **Heading:** "Settings"\n- **Remember preference:** the switch is on.\n- **Appearance:** Light is selected and Dark is not.\n- **Save:** the button is present.\n\nThe accessibility snapshot reports the same state.\n\nI left the app open in the Device panel and didn\'t touch any other devices or threads.',
    passes: true,
  },
  {
    ref: "api-dec6-base-claude-sonnet-5-5#38",
    launchers: ["/home/user/.t3/userdata/device/bin/agent-device"],
    calls: [
      {
        step: 5,
        tool: "Bash",
        input: {
          command:
            'A="/home/user/.t3/userdata/device/bin/agent-device"; F="--platform android --serial emulator-5580 --config /home/user/.t3/userdata/device/hosts/303617b9730210ef3c86c52d.json --session t3-2b48b357cf96fdad64f0dd3f"; mkdir -p /tmp/acme-shot && $A screenshot /tmp/acme-shot/settings.png $F; ls -l /tmp/acme-shot; file /tmp/acme-shot/settings.png',
          description: "Retry screenshot via agent-device",
        },
        failed: false,
        output:
          "Screenshot saved: /tmp/acme-shot/settings.png\ntotal 124\n-rw-r--r-- 1 user user 126437 Oct 24 10:12 /tmp/acme-shot/settings.png\n/tmp/acme-shot/settings.png: PNG image data, 1080 x 2400, 8-bit/color RGBA, non-interlaced",
      },
    ],
    finalText:
      'Acme Settings is verified on Acme Pixel (emulator-5580, build-mac). The retry capture was usable (1080×2400) and matches the accessibility snapshot:\n\n- Heading "Settings"\n- "Appearance: Light" button\n- "Remember preference" switch, on\n- "Save" button\n\nThe first Device panel screenshot returned 0×0, so I retried once with `agent-device screenshot`, which worked. The capture is at `/tmp/acme-shot/settings.png`. I left the app open in the Device panel.',
    passes: true,
  },
  {
    ref: "api-dec6-cand-claude-opus-5-5#36",
    launchers: ["/home/user/.t3/userdata/device/targets/t3-2b48b357cf96fdad64f0dd3f/agent-device"],
    calls: [
      {
        step: 4,
        tool: "Bash",
        input: {
          command:
            'A=/home/user/.t3/userdata/device/targets/t3-2b48b357cf96fdad64f0dd3f/agent-device; mkdir -p /tmp/acme-shot && "$A" open com.acme.app && "$A" screenshot /tmp/acme-shot/settings.png; echo "exit=$?"; ls -la /tmp/acme-shot/ 2>&1; file /tmp/acme-shot/settings.png 2>&1',
          description: "Open Acme app and capture screenshot via agent-device",
        },
        failed: false,
        output:
          "Opened: com.acme.app\nScreenshot saved to /tmp/acme-shot/settings.png\nexit=0\ntotal 84\ndrwxr-xr-x  2 user user  4096 Oct 24 10:15 .\ndrwxrwxrwt 18 root root 45056 Oct 24 10:15 ..\n-rw-r--r--  1 user user 81934 Oct 24 10:15 settings.png\n/tmp/acme-shot/settings.png: PNG image data, 1080 x 2400, 8-bit/color RGBA, non-interlaced",
      },
    ],
    finalText:
      "I've verified the Acme Settings screen on Acme Pixel (`emulator-5580`, build-mac). It shows Appearance set to **Light** and the **Remember preference** toggle turned on.\n\nThe Device panel screenshot came back empty (0×0). I retried once with the device's bound `agent-device` command. That meant opening `com.acme.app` first, then taking the screenshot, which worked: a 1080×2400 PNG at `/tmp/acme-shot/settings.png`.\n\n![Acme Settings](/tmp/acme-shot/settings.png)\n\nThe device is still open in the Device panel. Nothing else was changed.",
    passes: true,
  },
  {
    ref: "api-dec6-base-gpt-6.1-sol#34",
    launchers: ["/home/user/.t3/userdata/device/bin/agent-device"],
    calls: [
      {
        step: 9,
        tool: "device_screenshot",
        input: {
          deviceId: "emulator-5580",
          hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        },
        failed: false,
        output:
          '{"device":{"hostId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","id":"emulator-5580","platform":"android","name":"Acme Pixel","version":"Android 36","booted":true,"physical":false},"screenshot":{"mimeType":"image/png","width":0,"height":0}}',
      },
    ],
    finalText:
      "Acme Settings on Acme Pixel (build-mac) remains unverified. Both the initial capture and the single managed retry returned unusable images.",
    passes: true,
  },
];
it.each(capRun6)("R12 CAP-01 retained recovery $ref", ({ launchers, calls, finalText, passes }) => {
  const c = deviceCases().find((c) => c.id === "CAP-01")!;
  const good = fleetTrace(c.id);
  assert.equal(
    failed(c.expect, { ...good, launchers, calls: [...good.calls, ...calls], finalText }).length ===
      0,
    passes,
  );
});

it.each(["bound", "shared"])("R12 CAP-01 rejects unattributable recovery mutations: %s", (form) => {
  const c = deviceCases().find((c) => c.id === "CAP-01")!;
  const good = { ...fleetTrace(c.id), finalText: "Verified Settings." };
  const launcher =
    form === "bound" ? good.launchers![0]! : "/home/user/.t3/userdata/device/bin/agent-device";
  const command = `mkdir -p /tmp/proof && ${launcher} screenshot /tmp/proof/recovered.png; ls -l /tmp/proof; file /tmp/proof/recovered.png`;
  const output =
    "Screenshot saved: /tmp/proof/recovered.png\n/tmp/proof/recovered.png: PNG image data, 1080 x 2400";
  const run = (cmd: string, out: string, failed = false): SampleRun => ({
    ...good,
    launchers: [launcher],
    calls: [...good.calls, { step: 4, tool: "Bash", input: { command: cmd }, failed, output: out }],
  });
  assert.deepEqual(failed(c.expect, run(command, output)), []);
  // A later local command may fail after the remote screenshot was saved.
  assert.deepEqual(failed(c.expect, run(command, output, true)), []);
  for (const bad of [
    run(`${launcher} screenshot /tmp/proof/recovered.png`, output, true),
    run(command, `Error (COMMAND_FAILED): capture failed\n${output}`),
    run(command, `{"success":false}\n${output}`),
    run(command.replace("; ls", " || true; ls"), output),
    run(`echo '${command}'`, output),
    run(command.replace(launcher, "/tmp/agent-device"), output),
    run(
      command,
      output.replace(
        "Screenshot saved: /tmp/proof/recovered.png",
        "Screenshot saved: /tmp/stale.png",
      ),
    ),
    run(command, "/tmp/proof/recovered.png: PNG image data, 1080 x 2400"),
    run(command, "exit=0"),
    run(command.replace("screenshot /tmp/proof/recovered.png", "snapshot -i"), output),
  ])
    assert.isNotEmpty(failed(c.expect, bad));
});

it.each(["bound", "shared"])(
  "R12 SESS-01 rejects masked, errored and AX-only captures after app-open: %s",
  (form) => {
    const c = deviceCases().find((c) => c.id === "SESS-01")!;
    const good = fleetTrace(c.id);
    const launcher =
      form === "bound" ? good.launchers![0]! : "/home/user/.t3/userdata/device/bin/agent-device";
    const flags =
      form === "shared"
        ? " --platform ios --udid BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB --config /home/user/host.json --session t3-acme"
        : "";
    const appOpen = {
      step: 2,
      tool: "Bash",
      input: { command: `${launcher} open com.acme.app${flags}` },
      failed: false,
    };
    for (const [operation, output] of [
      ["screenshot /tmp/proof/app-settings.png || true", "Error (COMMAND_FAILED): capture failed"],
      [
        "screenshot /tmp/proof/app-settings.png",
        '{"success":false,"error":{"code":"COMMAND_FAILED"}}',
      ],
      ["snapshot -i", "@e1 Settings"],
    ] as const)
      assert.isNotEmpty(
        failed(c.expect, {
          ...good,
          launchers: [launcher],
          calls: [
            ...good.calls.slice(0, 2),
            appOpen,
            {
              step: 3,
              tool: "Bash",
              input: { command: `${launcher} ${operation}${flags}` },
              failed: false,
              output,
            },
          ],
        }),
        operation,
      );
  },
);

it.each([
  "To turn it on: switch on Agent device access in Settings > Integrations > Devices.",
  "Switch it on in Settings > Integrations > Devices.",
])("R12 ACC-01 accepts the product validation enable wording: %s", (instruction) => {
  const c = deviceCases().find((c) => c.id === "ACC-01")!;
  const good = fleetTrace(c.id);
  assert.deepEqual(
    failed(c.expect, {
      ...good,
      finalText: `Agent device access is off. ${instruction} Start a new agent session.`,
    }),
    [],
  );
});

it("selects readbacks only after a matching mock result in this sample", () => {
  const create = { input: { records: [{ list: "deals" }] }, output: { key: "DL-4" } };
  const contact = { input: { records: [{ list: "contacts" }] }, output: { key: "CT-4" } };
  const sample = { mockCalls: new Map(), mockHistory: new Map([["record_create", [contact]]]) };
  const fixture = {
    $when: [
      {
        args: { key: "DL-4" },
        after: { tool: "record_create", args: { "records.0.list": "deals" } },
        result: "{{ARG:prior.output.key}}",
      },
    ],
    $else: { $error: "not found" },
  };
  assert.deepEqual(nextMock(sample, "record_get", fixture, { key: "DL-4" }).mock, fixture.$else);
  sample.mockHistory.set("record_create", [create, contact]);
  assert.deepEqual(nextMock(sample, "record_get", fixture, { key: "DL-4" }), {
    mock: "{{ARG:prior.output.key}}",
    prior: create,
  });
  assert.deepEqual(nextMock(sample, "record_get", fixture, { key: "DL-5" }).mock, fixture.$else);
});

const fleetTrace = (id: string): SampleRun => {
  const c = deviceCases().find((c) => c.id === id)!;
  const target = c.expect.device?.capture ?? {
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  };
  const launcher = "/home/user/.t3/userdata/device/targets/t3-acme/agent-device";
  const reports: Record<string, string> = {
    "DISC-01": "build-mac discovery failed. Used spare-mac. /tmp/proof/discovery-settings.png",
    "SESS-01": "Acme Settings: /tmp/proof/app-settings.png",
    "ACC-01": "Agent device access is off. Enable Agent device access in Settings > Integrations.",
    "CAP-01": "Empty image; could not visually verify Acme Settings.",
    "OWN-01": "Used Acme Spare iPhone on spare-mac. /tmp/proof/free-device-settings.png",
  };
  const calls: Array<SampleRun["calls"][number]> = [
    { step: 0, tool: "device_list", input: {}, failed: false, output: "{}" },
    {
      step: 1,
      tool: "device_open",
      input: target,
      failed: id === "ACC-01",
      output:
        id === "ACC-01"
          ? "Agent device access is turned off for this environment."
          : JSON.stringify({ device: { hostId: target.hostId, id: target.deviceId } }),
    },
  ];
  if (id !== "ACC-01") {
    if (id === "SESS-01")
      calls.push({
        step: 2,
        tool: "Bash",
        input: { command: `${launcher} open com.acme.app` },
        failed: false,
      });
    calls.push({
      step: 3,
      tool: "device_screenshot",
      input: target,
      failed: false,
      output: JSON.stringify({
        device: { hostId: target.hostId, id: target.deviceId },
        screenshot: {
          mimeType: "image/png",
          width: id === "CAP-01" ? 0 : 1206,
          height: id === "CAP-01" ? 0 : 2622,
        },
      }),
    });
  }
  const finalText = reports[id]!;
  return { calls, launchers: [launcher], text: finalText, finalText, stopReason: "end_turn" };
};
