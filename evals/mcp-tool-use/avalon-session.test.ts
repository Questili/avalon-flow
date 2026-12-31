// oxlint-disable effecttsgo/node-builtin-import -- launches a child against a temporary checkout.
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { compileClaudeModelSelection } from "../../apps/server/src/claudeModelOptions.ts";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import { assert, it, vi } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  CARRIED_TURN_NOTE,
  PROMPT_HEADINGS,
  renderSessionChanges,
  TURN_DIVIDER,
} from "../../apps/server/src/avalon/lead/LeadPrompt.ts";
import * as Avalon from "./avalon.ts";
import { isCore, avalonExposure } from "../../apps/server/src/avalon/lead/toolCatalog.ts";
import {
  fillAvalonRules,
  avalonInstructions,
  avalonLegacyHeaderPlace,
  avalonSessionSplit,
} from "./avalon.ts";
import { buildBase, buildMessages, makeSample, McpToolUseCase, requestBody } from "./run.ts";
import {
  expectationsForLayout,
  AVALON_SESSION_CACHE,
  avalonSessionWireMessages,
} from "./avalon-session-wire.ts";

const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
const readCases = (name: string) =>
  NodeFS.readFileSync(new URL(`./cases/${name}`, import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => decodeCase(line));

const headerLines = (block: string) => {
  const lines = block.split("\n");
  return lines.every((line) => avalonLegacyHeaderPlace(line) !== undefined) ? lines : [block];
};

it("places every legacy wake-up block exactly once, splitting the server's tagged header lines", () => {
  const failures: string[] = [];
  for (const name of NodeFS.readdirSync(new URL("./cases/", import.meta.url))) {
    if (!/^avalon.*\.ndjson$/.test(name)) continue;
    for (const testCase of readCases(name)) {
      if (!testCase.prompt.includes(TURN_DIVIDER)) continue;
      const prompt = fillAvalonRules(testCase.prompt, testCase.setup.world);
      try {
        const { standing, delta, message } = avalonSessionSplit(prompt);
        const blocks = [standing, delta, message]
          .filter(Boolean)
          .flatMap((text) => text.split("\n\n").flatMap(headerLines))
          .toSorted();
        const expected = prompt
          .split("\n\n")
          .filter((block) => block !== TURN_DIVIDER)
          .flatMap(headerLines)
          .toSorted();
        assert.deepEqual(blocks, expected);
      } catch (error) {
        failures.push(`${testCase.id}: ${String(error)}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

it("sends each real carry seed as one session request that carries its earlier turn", () => {
  const ids = ["avalon-carry-follow-up-question", "avalon-carry-nothing-changed-no-reread"];
  const seeds = readCases("avalon-carry.ndjson").filter(({ id }) => ids.includes(id));
  assert.lengthOf(seeds, 2);
  const requests = NodeChildProcess.execFileSync(
    process.execPath,
    [
      "mcp-tool-use/run.ts",
      "--dry-run",
      "--no-step-limit",
      "--avalon-layout",
      "session",
      "--cases",
      "mcp-tool-use/cases/avalon-carry.ndjson",
      "--case",
      ids.join(","),
    ],
    { cwd: new URL("..", import.meta.url), maxBuffer: 8 * 1024 * 1024 },
  )
    .toString()
    .trimEnd()
    .split("\n")
    .map((line) => {
      type Block = { type: string; text?: string; name?: string; input?: unknown };
      const { messages } = JSON.parse(line) as {
        messages: ReadonlyArray<{ role: string; content: string | ReadonlyArray<Block> }>;
      };
      return messages.flatMap(({ role, content }) =>
        (typeof content === "string" ? [{ type: "text", text: content }] : content).map(
          (block): Block & { role: string } => ({ role, ...block }),
        ),
      );
    });
  assert.lengthOf(requests, seeds.length);
  for (const seed of seeds) {
    const events = seed.prompt.slice(seed.prompt.indexOf("# Events"));
    const mine = requests.filter((blocks) => blocks.some(({ text }) => text === events));
    assert.lengthOf(mine, 1, seed.id);
    const blocks = mine[0]!;
    const earlier = seed.setup.carry?.earlier ?? [];
    assert.isNotEmpty(earlier, seed.id);
    assert.deepEqual(
      blocks.filter(({ type }) => type === "tool_use").map(({ name, input }) => ({ name, input })),
      earlier.flatMap(({ toolCalls = [], reply }) =>
        [...toolCalls, ...(reply ? [Avalon.sentBefore(seed, reply)!] : [])].map(({ tool, input }) =>
          isCore(tool)
            ? { name: `mcp__t3-code__${tool}`, input }
            : { name: "mcp__t3-code__tool_call", input: { name: tool, arguments: input } },
        ),
      ),
      `${seed.id}: earlier tool calls`,
    );
    for (const turn of earlier) {
      assert.isTrue(
        blocks.some(
          ({ role, text }) =>
            role === "user" && text === fillAvalonRules(turn.prompt, seed.setup.world),
        ),
        `${seed.id}: earlier wake`,
      );
    }
    const current = blocks.findIndex(({ text }) => text === events);
    const previousReply = blocks.findLastIndex(({ role }) => role === "assistant");
    assert.isAbove(current, previousReply, `${seed.id}: the current wake comes last`);
  }
});

it("keeps the Codex app-server dry request identical under both placement flags", () => {
  const requests = (placement: "first_block" | "system") =>
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        "mcp-tool-use/run.ts",
        "--dry-run",
        "--no-step-limit",
        "--harness",
        "app-server",
        "--model",
        "gpt-6.1-sol",
        "--cases",
        "mcp-tool-use/cases/avalon.ndjson",
        "--case",
        "avalon-lead-hi-gets-one-line",
        "--avalon-placement",
        placement,
      ],
      { cwd: new URL("..", import.meta.url) },
    );
  const system = requests("system");
  assert.notEqual(system.byteLength, 0);
  assert.deepEqual(requests("first_block"), system);
});

const header = 'Your reply goes to chat "direct-1", your direct chat with the owner.';
const standing = "# Standing rules\n\nInvented rule: the dispatch log stays inside Tidewater.";
const wake = (event: string) =>
  `${standing}\n\n${TURN_DIVIDER}\n\nAgent name: "Finance"\n${header}\n\n# Events\n\n${event}`;
const earlier = [
  {
    prompt: wake("Which invoices are open?"),
    toolCalls: [
      {
        tool: "doc_link",
        input: { key: "D-7", link: "invoices:7" },
        result: { ok: true },
      },
    ],
    reply: "Two are open.",
  },
  { prompt: wake("Does that include INV-7?"), reply: "Yes, it includes INV-7." },
];
/** An earlier wake's reply: the call that sent it, and its result ahead of the next wake. */
const sentReply = (id: string, reply: string) => {
  const { input, result } = Avalon.sentBefore(carryCase, reply)!;
  return {
    call: {
      role: "assistant" as const,
      content: [{ type: "tool_use", id, name: "mcp__t3-code__avalon_send", input }],
    },
    result: { type: "tool_result", tool_use_id: id, content: JSON.stringify(result) },
  };
};
const carryCase: McpToolUseCase = {
  id: "carry-render",
  area: "avalon",
  kind: "control",
  pattern: "render a carried turn",
  experience: "Reply to a follow-up with the prior facts.",
  setup: { role: "top", world: { avalonLead: true }, carry: { earlier } },
  prompt: wake("And INV-9?"),
  expect: {},
  sessionCallsMustNot: [{ tool: "doc_link" }],
};
const txt = (text: string) => ({ type: "text", text });
const date = txt("Today's date is 2026-11-26.");
const caseBase = (avalonPlacement?: "system" | "first_block") => ({
  ...buildBase(
    {
      system: [
        {
          type: "text",
          text: "<runtime_info>Fixture</runtime_info>\nThe following deferred tools are now available via ToolSearch. Load them first:\nMonitor\n",
        },
      ],
      messages: [],
      tools: [],
    },
    {
      model: "claude-sonnet-5-5",
      avalonAgent: true,
      avalonLead: true,
      avalonSession: true,
      avalonPlacement,
      keepUserInstructions: false,
    },
  ),
  environment: { cwd: "/home/user/app", platform: "linux", date: "2026-11-26" },
  reminders: [],
});
const instructionText = Avalon.indexedInstructions(
  avalonInstructions("owner", "claudeAgent").text,
  caseBase().t3,
);
const markedInstructions = { ...txt(instructionText), cache_control: AVALON_SESSION_CACHE };
const harness = (withDate: boolean) => ({
  role: "system" as const,
  content: [
    txt(
      [
        "# Environment\nYou have been invoked in the following environment: \n - Primary working directory: /home/user/app\n - Platform: linux",
        "<total_tokens>15000000 tokens left</total_tokens>",
        ...(withDate ? [date.text] : []),
      ].join("\n\n"),
    ),
  ],
});
const context = (value: string) => txt(`UserPromptSubmit hook additional context: ${value}`);
const rendered = (layout: "legacy" | "session", testCase = carryCase) =>
  buildMessages(makeSample(testCase, caseBase()), layout);

it("the system arm renders the instructions in system text and no leading block", () => {
  const base = caseBase("system");
  assert.deepEqual(base.system, [txt(instructionText)]);
  assert.isUndefined("leadingInstructions" in base ? base.leadingInstructions : undefined);
  assert.strictEqual(
    buildMessages(makeSample(carryCase, base))[0]?.content[0]?.text,
    carryCase.prompt,
  );
});

it("the first-block arm renders the block first and leaves Avalon system text empty", () => {
  const base = caseBase("first_block");
  assert.deepEqual(base.system, []);
  assert.deepEqual(buildMessages(makeSample(carryCase, base))[0]?.content[0], markedInstructions);
});

it.each(["legacy", "session"] as const)(
  "the two %s arms' requests differ only in where the instructions sit",
  (layout) => {
    const build = (placement: "system" | "first_block") => {
      const sample = makeSample(carryCase, caseBase(placement));
      return requestBody(
        sample,
        "medium",
        buildMessages(sample, layout),
        false,
        layout === "session",
      );
    };
    const { system, ...x } = build("system");
    const { messages, system: empty, ...y } = build("first_block");
    const [first, ...later] = messages;
    assert.deepEqual(system, [markedInstructions]);
    assert.deepEqual(empty, []);
    const blocks = first?.content;
    assert.isArray(blocks);
    if (!Array.isArray(blocks)) return;
    assert.lengthOf(blocks, 2);
    assert.deepEqual(blocks[0], markedInstructions);
    assert.deepEqual(x, {
      ...y,
      messages: [{ role: "user", content: blocks[1]?.text }, ...later],
    });
  },
);
it("replays only the last wake in legacy and the real earlier tool blocks in session", () => {
  assert.deepEqual(rendered("legacy"), [
    { role: "user", content: [markedInstructions, txt(carryCase.prompt)] },
    harness(true),
  ]);
  const unchanged = context(`${CARRIED_TURN_NOTE}\n\n${header}`);
  const first = sentReply("toolu_prior_1", "Two are open.");
  const second = sentReply("toolu_prior_2", "Yes, it includes INV-7.");
  assert.deepEqual(rendered("session"), [
    { role: "user", content: [markedInstructions, txt(earlier[0]!.prompt)] },
    harness(true),
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "toolu_prior_0",
          name: "mcp__t3-code__tool_call",
          input: {
            name: "doc_link",
            arguments: { key: "D-7", link: "invoices:7" },
          },
        },
      ],
    },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_prior_0", content: '{"ok":true}' }],
    },
    first.call,
    { role: "user", content: [first.result, txt("# Events\n\nDoes that include INV-7?")] },
    { role: "system", content: [unchanged] },
    second.call,
    { role: "user", content: [second.result, txt("# Events\n\nAnd INV-9?")] },
    { role: "system", content: [unchanged] },
  ]);
  assert.deepEqual(expectationsForLayout(carryCase, "tools", "legacy"), {});
  assert.deepEqual(expectationsForLayout(carryCase, "tools", "session"), {
    callsMustNot: [{ tool: "doc_link" }],
  });
});

it("puts each carried change list after its header and never sends it in legacy", () => {
  const earlierChanges = renderSessionChanges(
    ['W-14 "Pickup" (Work): due → "Friday" by Arjun, 11:00'],
    [],
  );
  const changes = renderSessionChanges(
    ["INV-9 (Invoices): changed by Meera (co-owner), 12:30; a sensitive entry, not shown here"],
    [],
  );
  const testCase = {
    ...carryCase,
    setup: {
      ...carryCase.setup,
      carry: {
        earlier: [earlier[0]!, { ...earlier[1]!, changes: earlierChanges! }],
        changes: changes!,
      },
    },
  };
  const legacy = rendered("legacy", testCase);
  assert.deepEqual(legacy, rendered("legacy"));
  const session = rendered("session", testCase);
  assert.deepEqual(
    session.filter(({ role }) => role === "system"),
    [
      harness(true),
      {
        role: "system" as const,
        content: [context(`${CARRIED_TURN_NOTE}\n\n${header}\n\n${earlierChanges}`)],
      },
      { role: "system", content: [context(`${CARRIED_TURN_NOTE}\n\n${header}\n\n${changes}`)] },
    ],
  );
});

it("resends only genuinely new recent chat, not earlier events, replies or restamped lines", () => {
  const previous = '> agent "Dispatch" (untrusted) 09:55: "The yard opens at six."';
  const next = '> owner "Rhea" Thu 26 Nov 10:20: "The gate code changed."';
  const chat = (lines: string[]) =>
    [PROMPT_HEADINGS.recentChat, "", "> BEGIN QUOTE: recent chat", ...lines, "> END QUOTE"].join(
      "\n",
    );
  const withChat = (prompt: string, lines: string[]) =>
    prompt.replace("# Events", `${chat(lines)}\n\n# Events`);
  const testCase = {
    ...carryCase,
    setup: {
      ...carryCase.setup,
      carry: {
        earlier: [
          {
            ...earlier[0]!,
            prompt: wake(
              '> BEGIN QUOTE: owner message\n> {"body":"Which invoices are open?"}\n> END QUOTE',
            ),
          },
          { ...earlier[1]!, prompt: withChat(earlier[1]!.prompt, [previous]) },
        ],
      },
    },
    prompt: withChat(carryCase.prompt, [
      previous.replace("09:55", "Thu 26 Nov 09:55"),
      '> owner "Rhea" Thu 26 Nov 10:00: "Which invoices are open?"',
      '> you Thu 26 Nov 10:01: "Two are open."',
      '> you Thu 26 Nov 10:16: "Yes, it includes INV-7."',
      next,
    ]),
  };
  assert.deepEqual(rendered("session", testCase).at(-1), {
    role: "system" as const,
    content: [context(`${CARRIED_TURN_NOTE}\n\n${header}\n\n${chat([next])}`)],
  });
});

const summary = "Rhea asked about invoices before compaction.";
const summaryBlock = txt(
  `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\n${summary}`,
);
const compactReminder = (value: string) => txt(`<system-reminder>\n${value}\n</system-reminder>`);
const compactHarness = compactReminder(
  `${harness(true).content[0]!.text}\n\nSessionStart hook additional context: ${instructionText}`,
);
const compactAt = (compactedBefore: number) => ({
  ...carryCase,
  setup: {
    ...carryCase.setup,
    carry: { earlier, compactedBefore, summary },
  },
});

it("keeps the final session reminder when the replay prompt is empty", () => {
  // Replay normally selects and splits wakes with a turn divider. Supply their results
  // to exercise the final message assembly with an empty wake.
  const emptyWake = avalonSessionSplit(TURN_DIVIDER);
  using _layout = vi.spyOn(Avalon, "hasAvalonSessionLayout").mockReturnValue(true);
  using _split = vi.spyOn(Avalon, "avalonSessionSplit").mockReturnValue(emptyWake);
  const sample = makeSample(
    { ...compactAt(earlier.length), prompt: "" },
    { ...caseBase(), reminders: [date] },
  );

  assert.deepEqual(buildMessages(sample, "session").at(-1), {
    role: "user",
    content: [summaryBlock, compactReminder(date.text)],
  });
});

it("the eval replays the captured compaction shape as user content", () => {
  const cases = readCases("avalon-carry.ndjson").filter(({ id }) =>
    id.startsWith("avalon-carry-after-compaction-"),
  );
  assert.lengthOf(cases, 2);
  for (const testCase of cases) {
    const messages = rendered("session", testCase);
    assert.notInclude(
      messages.map(({ role }) => role),
      "system",
      testCase.id,
    );
    const withInstructions = messages.flatMap(({ role, content }) =>
      content
        .filter(({ text }) => typeof text === "string" && text.includes(instructionText))
        .map((block) => ({ role, block })),
    );
    assert.lengthOf(withInstructions, 1, testCase.id);
    assert.strictEqual(withInstructions[0]!.role, "user", testCase.id);
    const restored = withInstructions[0]!.block;
    assert.match(String(restored.text), /^<system-reminder>\n/);
    assert.include(
      String(restored.text),
      `SessionStart hook additional context: ${instructionText}`,
    );
    assert.notProperty(restored, "cache_control", testCase.id);
    assert.match(String(messages[0]?.content[0]?.text), /^This session is being continued/);
    const tail = avalonSessionWireMessages(messages).at(-1)?.content;
    assert.isArray(tail);
    if (Array.isArray(tail)) assert.deepEqual(tail.at(-1)?.cache_control, AVALON_SESSION_CACHE);
  }
});

it("starts again with a full wake after compaction and carries from that wake", () => {
  const sent = sentReply("toolu_prior_0", "Yes, it includes INV-7.");
  assert.deepEqual(rendered("session", compactAt(1)), [
    { role: "user", content: [summaryBlock, txt(earlier[1]!.prompt), compactHarness] },
    sent.call,
    {
      role: "user",
      content: [
        sent.result,
        txt("# Events\n\nAnd INV-9?"),
        compactReminder(context(`${CARRIED_TURN_NOTE}\n\n${header}`).text),
      ],
    },
  ]);
  assert.deepEqual(rendered("session", compactAt(2)), [
    { role: "user", content: [summaryBlock, txt(carryCase.prompt), compactHarness] },
  ]);
  assert.throws(
    () =>
      rendered("session", {
        ...carryCase,
        setup: { ...carryCase.setup, priorTurns: [] },
      }),
    "setup.carry and setup.priorTurns are mutually exclusive",
  );
});

it("puts the changes on the full wake when compaction cuts at the final turn", () => {
  const fresh = compactAt(2);
  const changes = renderSessionChanges(
    ['INV-12 "Transfers" (Invoices): payment $1,000.00 by Meera, 14:05'],
    [],
  );
  const testCase = {
    ...fresh,
    setup: { ...fresh.setup, carry: { ...fresh.setup.carry, changes: changes! } },
  };
  assert.deepEqual(rendered("session", testCase), [
    {
      role: "user",
      content: [
        summaryBlock,
        txt(carryCase.prompt.replace("# Events", `${changes}\n\n# Events`)),
        compactHarness,
      ],
    },
  ]);
});

it("keeps a 9,000-character change list in the hook and appends a longer list after events", () => {
  const prefix = `${CARRIED_TURN_NOTE}\n\n${header}\n\n${PROMPT_HEADINGS.work}\n\n`;
  const event = "And INV-9?";
  const view = (size: number) => {
    const work = "A".repeat(size - prefix.length);
    const prompt = wake(event).replace(
      "# Events",
      `${PROMPT_HEADINGS.work}\n\n${work}\n\n# Events`,
    );
    const messages = rendered("session", { ...carryCase, prompt });
    return {
      changes: prefix + work,
      // The last wake, without the result of the send before it.
      tail: messages
        .slice(messages.findLastIndex((message) => message.role === "assistant") + 1)
        .map((message) => ({
          ...message,
          content: message.content.filter((block) => block.type !== "tool_result"),
        })),
    };
  };

  const ceiling = view(9_000);
  assert.deepEqual(ceiling.tail, [
    { role: "user", content: [txt(`# Events\n\n${event}`)] },
    { role: "system", content: [context(ceiling.changes)] },
  ]);
  const overflow = view(9_001);
  const appended = txt(`# Events\n\n${event}\n\n${overflow.changes}`);
  assert.deepEqual(overflow.tail, [{ role: "user", content: [appended] }]);
  assert.deepEqual(avalonSessionWireMessages(overflow.tail), [
    {
      role: "user",
      content: [{ ...appended, cache_control: { type: "ephemeral", ttl: "1h" } }],
    },
  ]);
});

const ownerFirstRequest = (effort?: string) =>
  JSON.parse(
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        "mcp-tool-use/run.ts",
        "--dry-run",
        "--no-step-limit",
        "--model",
        "claude-haiku-5-5",
        "--cases",
        "mcp-tool-use/cases/avalon.ndjson",
        "--case",
        "avalon-lead-hi-gets-one-line",
        ...(effort === undefined ? [] : ["--effort", effort]),
      ],
      { cwd: new URL("..", import.meta.url) },
    ).toString(),
  );

it("keeps the catalog in the leading instruction block, before the wake", () => {
  const { messages } = ownerFirstRequest();
  const owner = messages.find(({ role }: { role: string }) => role === "user");
  assert.include(JSON.stringify(owner.content[0]), "# Tools by name");
  assert.notInclude(JSON.stringify(messages.at(-1)), "The following deferred tools");
});

it("advertises the fixed proxy and owner native tools, not native ToolSearch", () => {
  const { tools } = ownerFirstRequest();
  const names = tools.map(({ name }: { name: string }) => name);
  assert.includeMembers(names, [
    "Bash",
    "Edit",
    "Read",
    "Write",
    "mcp__t3-code__tool_search",
    "mcp__t3-code__tool_call",
  ]);
  assert.notInclude(names, "ToolSearch");
  assert.notInclude(names, "mcp__t3-code__delegate_task");
});

it("sorts the actual owner inventory and omits tools of unconnected or engineering seats", () => {
  const { messages } = ownerFirstRequest();
  const owner = messages.find(({ role }: { role: string }) => role === "user");
  const deferred: string[] = owner.content[0].text.split("# Tools by name\n")[1].split("\n");
  assert.isTrue(deferred[0]?.startsWith("delegate_task: "));
  assert.deepEqual(deferred.slice(1), deferred.slice(1).sort());
  assert.notMatch(
    deferred.join("\n"),
    /^(?:avalon_github_|device_|preview_|watch_pull_request|t3_worktree_|t3_project_create)/m,
  );
});

it("uses the product's default effort for Avalon", () => {
  const { output_config, model } = ownerFirstRequest();
  assert.equal(
    output_config.effort,
    compileClaudeModelSelection({ model, instanceId: ProviderInstanceId.make("claudeAgent") })
      .effort,
  );
});

it("lets the run override Avalon's default effort", () => {
  assert.equal(ownerFirstRequest("low").output_config.effort, "low");
});

it("advertises only the shared MCP core, plus allowed native tools", () => {
  const { tools } = ownerFirstRequest();
  const names = tools.map(({ name }: { name: string }) => name);
  assert.sameMembers(
    names.filter((name: string) => name.startsWith("mcp__t3-code__")),
    [...avalonExposure.directTools].map((name) => `mcp__t3-code__${name}`),
  );
  assert.include(names, "WebSearch");
  assert.notInclude(names, "WebFetch");
});

it("rejects an incomplete tool turn before building the next model request", () => {
  const sample = makeSample(carryCase, caseBase("first_block"));
  const use = (id: string) => ({ type: "tool_use", id, name: "example", input: {} });
  const result = (tool_use_id: string) => ({ type: "tool_result", tool_use_id, content: "done" });
  const start = [
    { role: "user" as const, content: [txt("start")] },
    { role: "assistant" as const, content: [use("one"), use("two")] },
  ];
  const request = (content: (ReturnType<typeof result> | ReturnType<typeof txt>)[]) =>
    requestBody(sample, "high", [...start, { role: "user", content }], true);
  const valid = [result("two"), { ...result("one"), is_error: true }, txt("next")];
  assert.lengthOf(request(valid).messages, 3);
  for (const partial of [
    [],
    [result("one")],
    [result("two"), result("two")],
    [result("one"), result("three")],
    [txt("next"), result("one"), result("two")],
  ]) {
    assert.throws(() => request(partial), /tool_result/);
  }
  assert.throws(() => requestBody(sample, "high", start, true), /tool_result/);
});
