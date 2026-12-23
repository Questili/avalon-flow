import { assert, expect, it } from "@effect/vitest";
import { Tool } from "effect/ai";

import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import { MAX_PROXY_SCHEMA_BYTES } from "../../mcp/McpToolExposure.ts";
import { AvalonConnectionsToolkit } from "../connections/mcp.ts";
import { AvalonPlaceToolkit } from "../featureMap/placeTool.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { inputPropertyPaths } from "../mcp/inputPropertyPaths.testHelper.ts";
import { AvalonChatToolkit } from "../mcp/AvalonChatToolkit.ts";
import contextBudget from "../mcp/agentContextBudget.json" with { type: "json" };
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { AvalonSalesToolkit } from "../sales/mcp.ts";
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonFilesReadToolkit } from "../files/mcp/readTools.ts";
import { AvalonFilesSaveToolkit } from "../files/mcp/saveTool.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { AvalonStatementToolkit } from "../work/mcp/statementTools.ts";
import { AvalonWorkToolkit } from "../work/mcp/tools.ts";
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
import { renderInstructions } from "./instructions.ts";

const avalonTools = [
  AvalonChatToolkit,
  AvalonLeadToolkit,
  AvalonWorkToolkit,
  AvalonPlaceToolkit,
  AvalonStatementToolkit,
  AvalonBillToolkit,
  AvalonDocsToolkit,
  AvalonFilesReadToolkit,
  AvalonFilesSaveToolkit,
  AvalonDocumentToolkit,
  AvalonConnectionsToolkit,
  AvalonPulseToolkit,
  AvalonSalesToolkit,
].flatMap((toolkit) => Object.values(toolkit.tools) as Array<Tool.Any>);

it("the same core serves a private or shared lead, and everything else derives one line from its description", () => {
  const names = avalonTools.map((tool) => tool.name);
  for (const name of AVALON_CORE) {
    assert.include(names, name);
    assert.isTrue(listedOnSharedThread(name), name);
  }
  const pinned = new Set<string>(PINNED_LEAD_TOOLS);
  const deferred = [...new Set([...Object.keys(SHARED_TOOLS), ...LEAD_T3_TOOLS])].filter(
    (name) => !avalonExposure.directTools.has(name),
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

it("names a person's own bottom bar in space_shape's index line, and overrides only listed tools", () => {
  // A model reading only the index must find where "my bottom bar" goes.
  assert.include(leadToolSummaries.space_shape, "bottom bar");
  assert.notMatch(leadToolSummaries.company_sections, /bar|dock/iu);
  for (const name of Object.keys(LEAD_SUMMARY_OVERRIDES))
    assert.include(leadToolNames, name, `stale index override: ${name}`);
});

it("omits the retired known_biller class from the advertised mail_rule schema", () => {
  const advertised = advertisedJsonSchema(AvalonLeadToolkit.tools.mail_rule, { avalon: true });
  assert.notInclude(JSON.stringify(advertised), "known_biller");
  assert.include(JSON.stringify(advertised), "client");
});

it("tells leads to post the list_define card for whoever asked and limits records_query side to tasks and promises", () => {
  const listDefine = Tool.getDescription(AvalonWorkToolkit.tools.list_define) ?? "";
  assert.include(listDefine, "posts the card in this chat, for whoever asked to tap");
  assert.notInclude(listDefine, "asking the owner");
  assert.strictEqual(leadToolSummaries.list_define, "Call as soon as asked to track something new");

  for (const placement of ["system", "leadingBlock"] as const) {
    const text = renderInstructions(placement);
    assert.include(text, "call list_define at once; the card is the asking");
    assert.notInclude(text, "New lists need later consent");
  }

  const recordsQuery = Tool.getDescription(AvalonWorkToolkit.tools.records_query) ?? "";
  assert.include(
    recordsQuery,
    "side (tasks and promises only; ours: we owe it, theirs: they owe us)",
  );
  assert.strictEqual(summarizeToolDescription(recordsQuery), "Find tasks and list rows");
});

it("describes Space edits, team scope, avalon_place about, and files_save target accurately", () => {
  const spaceShapeDesc = Tool.getDescription(AvalonWorkToolkit.tools.space_shape) ?? "";
  assert.include(spaceShapeDesc, "Create, hide or undo in Chief DM only");
  assert.include(spaceShapeDesc, "archive with space only, never strip parts");
  assert.include(spaceShapeDesc, "Personal unless team asked");
  assert.include(spaceShapeDesc, '"source":{"list":"deals","sort":{"field":"due","dir":"asc"}}');

  const pipelineSchema = advertisedJsonSchema(AvalonSalesToolkit.tools.pipeline_read, {
    avalon: true,
  });
  assert.notInclude((pipelineSchema.required as ReadonlyArray<string> | undefined) ?? [], "view");

  for (const name of ["space_read", "space_shape"] as const) {
    const schema = advertisedJsonSchema(AvalonWorkToolkit.tools[name], { avalon: true });
    const desc = (schema.properties as Record<string, { description?: string }> | undefined)?.team
      ?.description;
    assert.isString(desc, `${name}.team should be described`);
    assert.include(desc!.toLowerCase(), "everyone");
  }

  const listDefineSchema = advertisedJsonSchema(AvalonWorkToolkit.tools.list_define, {
    avalon: true,
  });
  const listTeamDesc = (
    listDefineSchema.properties as Record<string, { description?: string }> | undefined
  )?.team?.description;
  assert.isString(listTeamDesc);
  assert.include(listTeamDesc!.toLowerCase(), "only when asked");

  const placeSchema = advertisedJsonSchema(AvalonPlaceToolkit.tools.avalon_place, { avalon: true });
  const aboutDesc = (placeSchema.properties as Record<string, { description?: string }> | undefined)
    ?.about?.description;
  assert.isString(aboutDesc);
  assert.notProperty(placeSchema.properties, "query");

  const filesSaveDesc = Tool.getDescription(AvalonFilesSaveToolkit.tools.files_save) ?? "";
  assert.include(filesSaveDesc, "target {parentId, name}");
  assert.include(filesSaveDesc, "target {task, name}");
  assert.include(filesSaveDesc, "target {id, revision}");
  assert.notInclude(filesSaveDesc, "(parentId and name)");
});
