import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tool from "effect/ai/Tool";

import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import { make, MAX_PROXY_SCHEMA_BYTES } from "../../mcp/McpToolExposure.ts";
import { AvalonConnectionsToolkit } from "../connections/mcp.ts";
import { AvalonPlaceToolkit } from "../featureMap/placeTool.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { inputPropertyPaths } from "../mcp/inputPropertyPaths.testHelper.ts";
import { AvalonChatToolkit } from "../mcp/AvalonChatToolkit.ts";
import contextBudget from "../mcp/agentContextBudget.json" with { type: "json" };
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { AvalonWebPageToolkit } from "./mcp/webPageTool.ts";
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonFilesReadToolkit } from "../files/mcp/readTools.ts";
import { AvalonFilesSaveToolkit } from "../files/mcp/saveTool.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { AvalonCompanyToolkit } from "../lead/mcp/companyTools.ts";
import { AVALON_CORE, avalonExposure, summarizeToolDescription } from "./toolCatalog.ts";
import {
  LEAD_SUMMARY_OVERRIDES,
  leadToolNames,
  leadToolSummaries,
  PINNED_LEAD_TOOLS,
} from "./leadToolIndex.ts";
import { listedOnSharedThread, SHARED_TOOLS } from "./SharedTools.ts";
import { LEAD_T3_TOOLS } from "./t3Tools.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";

const alwaysRefused = new Set([
  "t3_thread_list",
  "t3_project_update",
  "t3_project_delete",
  "t3_worktree_handoff",
  "write_pull_request_guides",
]);

const avalonTools = [
  AvalonChatToolkit,
  AvalonLeadToolkit,
  AvalonCompanyToolkit,
  AvalonPlaceToolkit,
  AvalonBillToolkit,
  AvalonDocsToolkit,
  AvalonFilesReadToolkit,
  AvalonFilesSaveToolkit,
  AvalonDocumentToolkit,
  AvalonConnectionsToolkit,
  AvalonPulseToolkit,
  AvalonWebPageToolkit,
].flatMap((toolkit) => Object.values(toolkit.tools) as Array<Tool.Any>);

it("the same core serves a private or shared lead, and everything else derives one line from its description", () => {
  const names = avalonTools.map((tool) => tool.name);
  for (const name of AVALON_CORE) {
    assert.include(names, name);
    assert.isTrue(listedOnSharedThread(name), name);
  }
  const pinned = new Set<string>(PINNED_LEAD_TOOLS);
  const deferred = [...new Set([...Object.keys(SHARED_TOOLS), ...LEAD_T3_TOOLS])].filter(
    (name) => !avalonExposure.directTools.has(name) && !alwaysRefused.has(name),
  );
  const expectedDeferred = [
    ...PINNED_LEAD_TOOLS.filter((name) => deferred.includes(name)),
    ...deferred.filter((name) => !pinned.has(name)).toSorted(),
  ];
  assert.deepStrictEqual(leadToolNames, expectedDeferred);
  for (const tool of avalonTools) {
    if (avalonExposure.directTools.has(tool.name)) {
      assert.isUndefined(leadToolSummaries[tool.name], tool.name);
      continue;
    }
    const summary = leadToolSummaries[tool.name];
    assert.isString(summary, tool.name);
    assert.strictEqual(
      summary,
      LEAD_SUMMARY_OVERRIDES[tool.name] ??
        summarizeToolDescription(Tool.getDescription(tool) ?? ""),
      tool.name,
    );
    assert.match(summary!, /^[^\n]{1,120}$/u, tool.name);
  }
  assert.notInclude([...avalonExposure.directTools], "money_propose");
  assert.deepStrictEqual(
    Object.entries(leadToolSummaries).filter(([, summary]) => summary.endsWith("…")),
    [],
    "Cut before it says what the tool does: give it a short line in LEAD_SUMMARY_OVERRIDES.",
  );
});

it("exposes answers, a recipient and close on the one ask tool, not defaults or actions", () => {
  const schema = advertisedJsonSchema(AvalonLeadToolkit.tools.avalon_ask, { avalon: true });
  expect(Object.keys(schema.properties ?? {})).toEqual(
    expect.arrayContaining(["to", "answers", "close", "draft"]),
  );
  expect(schema.properties).not.toHaveProperty("default");
  expect(schema.properties).not.toHaveProperty("options");
});

const utf8 = (text: string) => Buffer.byteLength(text, "utf8");

it("each Avalon tool's description and input schema weigh no more than the budget pins", () => {
  const measured = Object.fromEntries<{ readonly desc: number; readonly schema: number }>(
    avalonTools.map((tool) => [
      tool.name,
      {
        desc: utf8(Tool.getDescription(tool) ?? ""),
        schema: utf8(JSON.stringify(advertisedJsonSchema(tool, { avalon: true }))),
      },
    ]),
  );
  assert.deepStrictEqual(
    avalonTools
      .filter((tool) =>
        `${Tool.getDescription(tool)}${JSON.stringify(advertisedJsonSchema(tool))}`.includes(
          "NO_REPLY",
        ),
      )
      .map((tool) => tool.name),
    [],
    "No tool tells an agent to write a marker word: avalon_skip ends a turn quietly.",
  );
  assert.deepStrictEqual(
    avalonTools
      .filter((tool) => {
        const description = Tool.getDescription(tool) ?? "";
        return (
          /\b(?:your|in) plain text\b/i.test(description) && !description.includes("avalon_send")
        );
      })
      .map((tool) => tool.name),
    [],
    "Where a trigger started the turn only avalon_send reaches anyone: no tool calls plain text the reply without it.",
  );
  const pinned: Readonly<Record<string, { readonly desc: number; readonly schema: number }>> =
    contextBudget.avalonLeadToolBytes;
  assert.sameMembers(
    Object.keys(measured),
    Object.keys(pinned),
    "Each Avalon Flow tool has its avalonLeadToolBytes pin in agentContextBudget.json, and each pin a tool.",
  );
  assert.deepStrictEqual(
    Object.entries(measured).flatMap(([name, bytes]) =>
      (["desc", "schema"] as const).flatMap((part) => {
        const pin = pinned[name]?.[part] ?? 0;
        return bytes[part] > pin ? [`${name}.${part}: ${bytes[part]} > ${pin}`] : [];
      }),
    ),
    [],
    "Over its pin in agentContextBudget.json: raise the pin to the measured value and say why in the PR. Before you add text, run the evals that cover it (evals/README.md).",
  );
});

it("an exact-name search can return each deferred tool in full within the proxy cap", () => {
  const oversize = avalonTools.flatMap((tool) => {
    if (avalonExposure.directTools.has(tool.name)) return [];
    const bytes = utf8(
      JSON.stringify({
        tools: [
          {
            name: tool.name,
            description: `${avalonExposure.callHint(tool.name)} ${Tool.getDescription(tool) ?? ""}`,
            inputSchema: advertisedJsonSchema(tool, { avalon: true }),
          },
        ],
      }),
    );
    return bytes > MAX_PROXY_SCHEMA_BYTES ? [`${tool.name}: ${bytes}`] : [];
  });
  assert.deepEqual(oversize, [], "The first exact-name match must fit in one proxy response.");
});

// Asked in a person's words, the tool that does it comes first and whole; T3's own schedule_task,
// which no Avalon turn can run, never stands in for it.
it.effect.each([
  ["remind me tomorrow", "avalon_defer"],
  ["set a reminder for Friday", "avalon_defer"],
  ["send an email", "avalon_connection_call"],
  ["send mail", "avalon_connection_call"],
  ["remember this fact", "memory_write"],
  ["remind me every week", "avalon_schedule"],
  ["recurring reminder", "avalon_schedule"],
  ["cancel a reminder", "avalon_cancel"],
  ["stop my recurring reminder", "avalon_cancel"],
  ["pause a routine", "avalon_schedule_control"],
] as const)("a plain-language search for %s finds %s with its schema", ([query, name]) =>
  Effect.gen(function* () {
    const exposure = make(
      () =>
        Effect.succeed(
          avalonTools.map((tool) => ({
            name: tool.name,
            description: Tool.getDescription(tool) ?? "",
            inputSchema: advertisedJsonSchema(tool, { avalon: true }),
          })),
        ),
      () => Effect.void,
      avalonExposure,
    );
    const found = yield* exposure.search("session", query);
    const [first] = found.tools;
    assert.strictEqual(first?.name, name);
    assert.isDefined(first?.inputSchema);
    assert.include(first?.description, "tool_call");
    assert.isAtMost(utf8(JSON.stringify({ tools: found.tools })), MAX_PROXY_SCHEMA_BYTES);
  }),
);

it("advertises every accepted chart key at every level", () => {
  const tool = AvalonLeadToolkit.tools.avalon_chart;
  const advertised = advertisedJsonSchema(tool, { avalon: true });
  assert.deepStrictEqual(
    inputPropertyPaths(advertised),
    inputPropertyPaths(Tool.getJsonSchema(tool)),
  );
});

it("advertises every memory write key except the filled-in source event, with a single operation enum", () => {
  const tool = AvalonLeadToolkit.tools.memory_write;
  const advertised = advertisedJsonSchema(tool, { avalon: true });
  assert.deepStrictEqual(
    inputPropertyPaths(advertised),
    inputPropertyPaths(Tool.getJsonSchema(tool)).difference(new Set(["sourceEventId"])),
  );
  expect(advertised.properties).toHaveProperty("item.properties.sender_mail_voice.description");
  expect(advertised.properties).toHaveProperty("op", {
    type: "string",
    enum: ["create", "update", "supersede", "invalidate"],
  });
});

it("offers reversible schedule controls separately from cancellation", () => {
  assert.isFalse(avalonExposure.directTools.has("avalon_schedule_control"));
  assert.include(leadToolNames, "avalon_schedule_control");
  assert.include(leadToolSummaries.avalon_schedule_control, "resume");
  const schema = advertisedJsonSchema(AvalonLeadToolkit.tools.avalon_schedule_control, {
    avalon: true,
  });
  expect(schema.properties).toHaveProperty("action.enum", ["pause", "resume", "runNow"]);
  expect(Object.keys(schema.properties ?? {})).toEqual(["action", "target"]);
});

it("overrides the index line of listed tools only", () => {
  for (const name of Object.keys(LEAD_SUMMARY_OVERRIDES))
    assert.include(leadToolNames, name, `stale index override: ${name}`);
});

it("omits the retired known_biller class from the advertised mail_rule schema", () => {
  const advertised = advertisedJsonSchema(AvalonLeadToolkit.tools.mail_rule, { avalon: true });
  assert.notInclude(JSON.stringify(advertised), "known_biller");
  assert.include(JSON.stringify(advertised), "client");
});
