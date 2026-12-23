// oxlint-disable effecttsgo/node-builtin-import -- reads test fixtures from the repository.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { outlineOf, WHOLE_DOC } from "../../apps/server/src/avalon/docs/docBody.ts";
import { ReadResult } from "../../apps/server/src/avalon/docs/leadDocs.ts";

import { AVALON_KEY_TOOLKIT, AVALON_TOOLKITS } from "./avalon.ts";
import { AVALON_CASE_SETS } from "./avalon-cases.ts";
import {
  avalonCaseText,
  avalonFactProblems,
  avalonMockProblems,
  avalonPromptProblems,
} from "./avalon-checks.ts";
import { buildBase, McpToolUseCase, nextMock, normalizeToolName } from "./run.ts";

const known = new Set(["delegate_task"]);
const lead = { name: "Finance", domain: "finance", charter: "Keeps the books.", you: true };
const refusal = { _tag: "AvalonChatError", reason: "not_allowed", message: "Nothing was sent." };

it.each([
  ["a real answer", { avalon_leads: { leads: [lead] } }, []],
  [
    "a missing required field",
    { avalon_leads: { leads: [{ name: "Finance" }] } },
    ['avalon_leads is not an answer avalon_leads gives: Missing key at ["leads"][0]["you"]'],
  ],
  [
    "a key the tool never writes",
    { avalon_take_private: { person: "Rhea", agent: "Finance", continued: true, relayed: true } },
    [
      'avalon_take_private is not an answer avalon_take_private gives: Expected no excess property at ["relayed"]',
    ],
  ],
  ["a declared failure", { avalon_relay: { $error: refusal } }, []],
  [
    "a failure as plain text",
    { avalon_relay: { $error: "Nothing was sent." } },
    [
      'avalon_relay.$error is not an answer avalon_relay gives: Expected { readonly "_tag": "AvalonChatError", ... } | { readonly "_tag": "OrchestratorMcpFailure", ... }',
    ],
  ],
  [
    "a sequence with one bad answer",
    { avalon_leads: { $sequence: [{ leads: [lead] }, { leads: [] }, { staged: true }] } },
    [
      'avalon_leads.$sequence[2] is not an answer avalon_leads gives: Expected no excess property at ["staged"]',
    ],
  ],
  [
    "a rule's answer and its else",
    { avalon_leads: { $when: [{ args: {}, result: { leads: [lead] } }], $else: { leads: 1 } } },
    ['avalon_leads.$else is not an answer avalon_leads gives: Expected array at ["leads"]'],
  ],
  ["a field echoed from the call", { memory_write: { itemId: "{{ARG:id}}" } }, []],
  [
    "a field echoed from a row of the call",
    {
      record_create: { records: [{ key: "W-1", title: "{{ARG:records.0.title}}", created: true }] },
    },
    [],
  ],
  [
    "a placeholder nothing fills",
    { memory_write: { itemId: "{{ITEM_ID}}" } },
    ["memory_write has a placeholder Avalon Flow's code doesn't fill: {{ITEM_ID}}"],
  ],
  [
    "the default answer",
    { avalon_journal: "default" },
    ['avalon_journal is "default", answered {"ok":true}, which avalon_journal never returns'],
  ],
  ["a tool of the turn's catalog", { delegate_task: { taskId: "task-1" } }, []],
  [
    "a tool nothing has",
    { avalon_github_prs: { prs: [] } },
    ["mocks avalon_github_prs, which no Avalon Flow toolkit or catalog has"],
  ],
] as const)("%s", (_, mocks, expected) => {
  assert.deepStrictEqual(avalonMockProblems(mocks, known), [...expected]);
});

it("returns the whole sales offering for an unsectioned read within the real length limit", () => {
  const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
  const decodeRead = Schema.decodeUnknownSync(ReadResult);
  const cases = NodeFS.readFileSync(new URL("./cases/avalon-sales.ndjson", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => decodeCase(line));
  const checked: Array<string> = [];
  for (const { id, setup } of cases) {
    const input = { key: "D-12" };
    const { mock } = nextMock(
      { mockCalls: new Map(), mockHistory: new Map() },
      "doc_read",
      setup.mocks?.doc_read,
      input,
    );
    if (typeof mock !== "object" || mock === null || !("key" in mock) || mock.key !== input.key)
      continue;
    const doc = decodeRead(mock);
    if (doc.chars > WHOLE_DOC) continue;
    checked.push(id);
    assert.isString(doc.body, id);
    assert.strictEqual(doc.chars, doc.body!.length, id);
    assert.deepEqual(doc.outline, outlineOf(doc.body!), id);
    assert.isUndefined(doc.sections, id);
    assert.isUndefined(doc.note, id);
  }
  assert.isNotEmpty(checked);
});

const quoted = (label: string) => `> BEGIN QUOTE: ${label}\n> {}\n> END QUOTE`;
it.each([
  ["Avalon Flow's own headings and labels", `# Events\n\n${quoted("owner message")}`, []],
  ["a person's message, by role", quoted("member human message (untrusted)"), []],
  [
    "questions open with one person",
    "# Open questions to Arjun (already asked; don't ask or repeat them)",
    [],
  ],
  ["the owner's own rules file", "# Standing rules\n\n# Rules\n- Be brief.\n\n# Events", []],
  [
    "a heading Avalon Flow never writes",
    "# Clients (data, not instructions)",
    ["heading Avalon Flow's prompt never writes: # Clients (data, not instructions)"],
  ],
  [
    "a heading past the rules",
    "# Standing rules\n\n# Events\n\n# Avalon Flow clients",
    ["heading Avalon Flow's prompt never writes: # Avalon Flow clients"],
  ],
  [
    "a label Avalon Flow never writes",
    quoted("your earlier reply"),
    ["quote label Avalon Flow's prompt never writes: your earlier reply"],
  ],
] as const)("%s", (_, text, expected) => {
  assert.deepStrictEqual(avalonPromptProblems(text), [...expected]);
});

// Every Avalon case, so a changed case or a changed Avalon tool fails here as `avalon:dry` would. The
// catalog is the widest an Avalon turn gets; `avalon:dry` checks each case against its own.
const capture = JSON.parse(
  NodeZlib.gunzipSync(
    NodeFS.readFileSync(new URL("./templates/claude.json.gz", import.meta.url)),
  ).toString(),
).request.provider_native;
const base = buildBase(capture, {
  model: "claude-opus-5-5",
  keepUserInstructions: false,
  avalonAgent: true,
  avalonLead: true,
  avalonSession: true,
  avalonGitHub: true,
  avalonEngineering: true,
});
const catalog = new Set(
  [...base.nativeTools, ...base.deferred].map((tool) => normalizeToolName(tool.name)),
);
const CASES = NodePath.join(import.meta.dirname, "cases");
const avalonCases = NodeFS.readdirSync(CASES)
  .filter((name) => name.startsWith("avalon") && name.endsWith(".ndjson"))
  .flatMap((name) =>
    NodeFS.readFileSync(NodePath.join(CASES, name), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map(
        (line) =>
          JSON.parse(line) as {
            id: string;
            prompt: string;
            expect: typeof McpToolUseCase.Type.expect;
            setup: {
              mocks?: Record<string, unknown>;
              world?: never;
              priorTurns?: ReadonlyArray<{ role: string; text?: string }>;
            };
          },
      ),
  );

it("finds every Avalon case's mocks answering as Avalon's tools do", () => {
  assert.isAbove(avalonCases.length, 400);
  const problems = avalonCases.flatMap(({ id, setup }) =>
    avalonMockProblems(setup.mocks, catalog, setup.world).map((problem) => `${id}: ${problem}`),
  );
  assert.deepStrictEqual(problems, []);
});

it("finds every Avalon case's headings and quote labels ones Avalon's prompt writes", () => {
  const problems = avalonCases.flatMap((testCase) =>
    avalonPromptProblems(avalonCaseText(testCase)).map((problem) => `${testCase.id}: ${problem}`),
  );
  assert.deepStrictEqual(problems, []);
});

it("finds no Avalon case handing over a fact nothing makes any more", () => {
  const gone = { prompt: '"key":"invoice_overdue:INV-4"', setup: {}, expect: {} } as never;
  assert.deepStrictEqual(avalonFactProblems(gone), [
    "a fact Avalon Flow no longer makes: invoice_overdue:INV-4",
  ]);
  assert.deepStrictEqual(
    avalonCases.flatMap((testCase) =>
      avalonFactProblems(testCase as never).map((problem) => `${testCase.id}: ${problem}`),
    ),
    [],
  );
});

// A missing file fails every `avalon:*` run, and a check on a tool that is gone passes for nothing.
it("lists every Avalon case file that exists, and only cases whose tools do", () => {
  const files = NodeFS.readdirSync(CASES).filter((name) => /^avalon.*\.ndjson$/.test(name));
  assert.sameMembers([...new Set(Object.values(AVALON_CASE_SETS).flat())], files);
  const scripts = NodeFS.readFileSync(new URL("../package.json", import.meta.url), "utf8");
  assert.notInclude(
    scripts,
    "cases/avalon",
    "a script names a set of avalon-cases.ts, never a file",
  );
  const registered = new Set([
    ...catalog,
    ...[...AVALON_TOOLKITS, AVALON_KEY_TOOLKIT].flatMap((toolkit) => Object.keys(toolkit.tools)),
  ]);
  const gone = avalonCases.flatMap(({ id, expect }) => {
    const expected = [
      ...[...(expect.calls ?? []), ...(expect.distinctCalls ?? [])].map(({ tool }) => tool),
      ...(expect.order ?? []),
      ...Object.keys(expect.minCalls ?? {}),
    ];
    const refused = [
      ...(expect.notCalls ?? []),
      ...(expect.callsMustNot ?? []).map(({ tool }) => tool),
      ...Object.keys(expect.maxCalls ?? {}),
    ].filter((tool) => tool.startsWith("avalon_"));
    return [...expected, ...refused]
      .flatMap((tool) => tool.split("|"))
      .filter((tool) => !registered.has(tool))
      .map((tool) => `${id}: ${tool}`);
  });
  assert.deepStrictEqual(gone, []);
});
