// Avalon's cases of the MCP tool-use runner, moved out of run.test.ts, which keeps T3's.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { assert, it } from "@effect/vitest";

import {
  answerToolCall,
  buildBase,
  buildMessages,
  gradeSample,
  makeSample,
  McpToolUseCase,
  runSample,
} from "./run.ts";
import type { AppServer, AppServerEvent } from "./appServer.ts";
import { placeAnswer } from "../../apps/server/src/avalon/featureMap/placeTool.ts";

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

it.effect("counts only posted Avalon segments toward reply limits", () =>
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
    for (const [avalon, before, posted] of [
      [true, status, final],
      [true, structured, `${structured}\n\n${final}`],
      [false, status, `${status}\n\n${final}`],
    ] as const) {
      const testCase = {
        ...childCase,
        setup: {
          role: "top",
          ...(avalon ? { world: { avalonLead: true } } : {}),
          shellMocks: [{ match: "^echo", output: "hi" }],
        },
        prompt: avalon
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
      avalonLead: true,
      avalonBills: true,
    });
    const testCase: McpToolUseCase = {
      ...childCase,
      setup: {
        role: "top",
        world: { avalonAgent: true, avalonLead: true },
        priorTurns: [
          {
            role: "assistant",
            toolCalls: [{ tool: "avalon_skip", input: {}, result: "Nothing sent." }],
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
          use("avalon_journal"),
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
          use("avalon_skip"),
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
    assert.include(run.calls.at(-1), { tool: "avalon_skip", failed: false });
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

it.effect("answers avalon_place without a mock in both layouts", () =>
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
      avalonLead: true,
      avalonSession: true,
    });
    const testCase: McpToolUseCase = {
      ...childCase,
      setup: { role: "top", world: { avalonAgent: true, avalonLead: true } },
      prompt: "Where do I do this?",
    };
    const name = "avalon_place";
    for (const avalonLayout of ["legacy", "session"] as const) {
      for (const [role, prompt] of [
        ["owner", testCase.prompt],
        ["member", 'You are talking with "Mina" (a teammate; role "Dispatch").'],
      ] as const) {
        const sample = makeSample({ ...testCase, prompt }, base);
        const runConfig = { ...config, avalonLayout };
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
          const expected = placeAnswer(about, role);
          assert.deepEqual("matches" in expected ? expected.matches.map(({ id }) => id) : "near", [
            ...expectedIds,
          ]);
          assert.isNotTrue(answer.is_error);
          assert.equal(answer.content, JSON.stringify(expected));
          if (expectedIds.length === 0) {
            assert.equal(
              expected.note,
              "Avalon Flow's map has no place for that. A Confirm card has its own No; a card that asks someone has its own Dismiss. For anything else, say you don't know where it is in Avalon Flow; don't guess a path.",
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
                    { tool: "avalon_place", input: { about: "add an agent" }, result: "default" },
                  ],
                },
              ],
            },
          },
          base,
        );
        const replayed = buildMessages(replay, avalonLayout).flatMap(({ content }) => content);
        assert.include(
          replayed.filter(({ type }) => type === "tool_result").map(({ content }) => content),
          JSON.stringify(placeAnswer("add an agent", role)),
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
